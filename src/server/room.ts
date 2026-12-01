import { DurableObject } from "cloudflare:workers";
import {
  AuthMessage,
  HEARTBEAT,
  ROOM_CLOSED_CODE,
  LEFT_CODE,
  JOINTS,
  PhoneToServerMessage,
  ScreenToServerMessage,
  type HowtoMessage,
  type Joint,
  type JoinedMessage,
  type LeftMessage,
  type PhaseMessage,
  type PlayResult,
  type RankingRejectReason,
  type RankingRejectedMessage,
  type RankingSavedMessage,
  type HeckleMessage,
  type ThrowMessage,
  type QueuedMessage,
  type SpectatingMessage,
  type RejectedMessage,
  type RelayedPongMessage,
  type RelayedTiltMessage,
  type RoomMessage,
  type ServerToPhoneMessage,
  type ServerToScreenMessage,
  type TeamNameMessage,
} from "../shared/messages.ts";
import { HECKLE_SERVER_INTERVAL_MS, THROW_SERVER_INTERVAL_MS } from "../shared/heckle.ts";
import { parseMessage } from "../shared/parse.ts";
import { RANKING_OBJECT_NAME } from "./ranking.ts";
import { judgeRanking, theoryTimeMs, type Play } from "./room-ranking.ts";
import { upgradeStoredPhase, type StoredPhase } from "./stored-phase.ts";
import { RECONNECT_GRACE_MS } from "../shared/room.ts";

/**
 * WebSocket に付けておく情報。休止（Hibernation）から戻っても残る。connectedAt は接続した時刻（ミリ秒）。
 * ip はスクリーンの接続元で、ランキング保存の回数を数える。前の版の接続には無い。
 * clientId は、スマホが接続の URL の client に付けてきた ID。付けていなければ無い。
 * スマホは、関節（joint）を持つか、参加列に並んでいる（queuedAt）か、野次専門（spectator）かのどれか1つ。
 * queuedAt は列に入った時刻で、小さいほど前。野次専門は、席が空いても関節を受け取らない。
 * departed は、切断を処理した、抜けるを受け付けた、または置き換えた接続のとき true
 */
type Attachment = { connectedAt: number; departed?: true } & (
  | { role: "screen"; ip?: string; pending?: true }
  | ({ role: "phone"; clientId?: string } & (
      | { joint: Joint; queuedAt?: undefined; spectator?: undefined }
      | { joint?: undefined; queuedAt: number; spectator?: undefined }
      | { joint?: undefined; queuedAt?: undefined; spectator: true }
    ))
);

type ScreenAttachment = Attachment & { role: "screen" };
/** ゴールへの返事 */
type RankingReply = RankingSavedMessage | RankingRejectedMessage;
type SeatedAttachment = Attachment & { role: "phone"; joint: Joint };
type QueuedAttachment = Attachment & { role: "phone"; joint?: undefined; queuedAt: number };
type SpectatorAttachment = Attachment & { role: "phone"; spectator: true };

/** 切れたスマホのためにとっておく関節。expiresAt（ミリ秒）を過ぎたら無いものとして扱う */
type Reservation = { clientId: string; joint: Joint; expiresAt: number };

/** ストレージに保持している、あとから席に入ったスマホに送るルームの状態 */
type SavedRoomState = {
  phase: PhaseMessage | undefined;
  countdownEndsAt: number | undefined;
  howto: HowtoMessage | undefined;
  teamName: TeamNameMessage | undefined;
};

/** 参加列に並んでいて切れたスマホのためにとっておく、列の位置。expiresAt（ミリ秒）を過ぎたら無いものとして扱う */
type QueueReservation = { clientId: string; queuedAt: number; expiresAt: number };

/** スクリーン・スマホを、同じ相手の新しい接続で置き換えたときの close コード */
const CLOSE_REPLACED = 4000;
/** 参加を断ったときの close コード */
const CLOSE_REJECTED = 4001;
/** ハートビートもメッセージも届かなくなった接続を閉じたときの close コード */
const CLOSE_TIMEOUT = 4002;

/** この時間、ハートビートもメッセージも届かない接続を、切れたとみなして閉じる */
const HEARTBEAT_TIMEOUT_MS = 15_000;
/** 切れた接続を調べるアラームを、これより短い間隔では置かない */
const MIN_STALE_CHECK_INTERVAL_MS = 1_000;
/** 誰もいなくなってから（作ってから誰も接続しないときは、作ってから）ルームを消すまでの時間 */
const ROOM_TTL_MS = 10 * 60_000;
/** 切れたスマホの関節を、同じ ID のスマホのためにとっておく時間 */
const RESERVATION_TTL_MS = RECONNECT_GRACE_MS;
/**
 * 参加列に並んでいて切れたスマホの位置を、とっておく時間。席の予約と違い、遊んでいる側を待たせない
 * （席が空いたら、戻るのを待たずに次のスマホを入れる）ので、長めにとる
 */
const QUEUE_RESERVATION_TTL_MS = 60_000;
/** スマホの ID の形。合わないものは、付いていないものとして扱う */
const CLIENT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** ストレージのキー。休止から戻っても残るように、メモリではなくストレージに置く */
const ROOM_CODE_KEY = "roomCode";
/** スクリーンのトークンの SHA-256。無いのは、トークンを入れる前に作ったルーム */
const SCREEN_TOKEN_HASH_KEY = "screenTokenHash";
/** 閉じたコードは再利用しない。休止から戻っても新しい参加を断る。 */
const CLOSED_KEY = "closed";
/** スクリーンから最後に受信した phase */
const PHASE_KEY = "phase";
/** 遊び方の間にスクリーンから最後に受信した howto */
const HOWTO_KEY = "howto";
/** スクリーンから最後に受信した team-name */
const TEAM_NAME_KEY = "teamName";
/** サーバーの時計でカウントダウンが終わる時刻（ミリ秒） */
const COUNTDOWN_ENDS_AT_KEY = "countdownEndsAt";
/** ランキングへの保存を判定するために保持するプレイ */
const PLAY_KEY = "play";
/**
 * 最後のゴールへの返事（ranking-saved か ranking-rejected）。つなぎ直したスクリーンに、phase（result）のあとに送り直す。
 * 返事を待つあいだに切れたスクリーンが、保存したのに「読めなかった」にならないように。次のプレイを始めたら消す
 */
const RANKING_REPLY_KEY = "rankingReply";
/** 誰もいないルームを消す時刻（ミリ秒）。誰かが接続しているあいだは無い */
const DELETE_AT_KEY = "deleteAt";
/** 関節の予約（Reservation[]）。期限を過ぎたものは、読むときに消す */
const RESERVATIONS_KEY = "reservations";
/** 参加列の位置の予約（QueueReservation[]）。期限を過ぎたものは、読むときに消す */
const QUEUE_RESERVATIONS_KEY = "queueReservations";

// ブラウザと Worker で型検査を共有しているため、Workers 固有のメソッドの型を補う
const workerSubtleCrypto = crypto.subtle as SubtleCrypto & {
  timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean;
};

/** ルームごとに1つ。WebSocket の接続を持ち、スマホとスクリーンの間でメッセージを中継する */
export class Room extends DurableObject<Env> {
  /**
   * 接続ごとに、最後にメッセージ（ハートビート以外）を受信した時刻。
   * ストレージに書くと受信のたびに書き込みが増えるので、メモリだけに置く。休止から戻ると空になる
   */
  private readonly lastMessageAt = new WeakMap<WebSocket, number>();
  /** 接続ごとに、最後に中継した野次の時刻。メモリだけに置く。休止から戻ると空になり、1回多く通ることがある */
  private readonly lastHeckleAt = new WeakMap<WebSocket, number>();
  /** 接続ごとに、最後に中継した玉の時刻。野次と同じく、メモリだけに置く */
  private readonly lastThrowAt = new WeakMap<WebSocket, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // ハートビートにはランタイムが返す。ハートビートのたびには Durable Object を起こさない
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT, HEARTBEAT));
  }

  /** ルームを作り、スクリーンのトークンを返す。同じコードのルームがすでにあれば undefined */
  async create(roomCode: string): Promise<string | undefined> {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const screenToken = btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const screenTokenHash = await hashScreenToken(screenToken);
    if ((await this.ctx.storage.get<string>(ROOM_CODE_KEY)) !== undefined) return undefined;
    await this.ctx.storage.put({
      [ROOM_CODE_KEY]: roomCode,
      [SCREEN_TOKEN_HASH_KEY]: screenTokenHash,
    });
    this.log({ event: "created" });
    // 誰も接続しないまま放っておかれたルームも消す
    await this.scheduleDeletion(Date.now());
    return screenToken;
  }

  /** 参加枠を取らず、終了していないルームかを調べる */
  async exists(): Promise<boolean> {
    return (
      (await this.ctx.storage.get<string>(ROOM_CODE_KEY)) !== undefined &&
      !(await this.ctx.storage.get<boolean>(CLOSED_KEY))
    );
  }

  override async fetch(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const role = params.get("role");
    if (role !== "screen" && role !== "phone") {
      return new Response("role には screen か phone を指定してください", { status: 400 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    const roomCode = await this.ctx.storage.get<string>(ROOM_CODE_KEY);
    if (roomCode === undefined || (await this.ctx.storage.get<boolean>(CLOSED_KEY))) {
      server.accept();
      this.reject(server, "no-room");
    } else if (role === "screen") {
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      const hash = await this.ctx.storage.get<ArrayBuffer>(SCREEN_TOKEN_HASH_KEY);
      this.ctx.acceptWebSocket(server, ["screen"]);
      server.serializeAttachment({
        role: "screen",
        pending: true,
        connectedAt: Date.now(),
        ip,
      } satisfies ScreenAttachment);
      // 変更前のルームでは、古い画面もつなぎ直せるようにする
      if (hash === undefined) await this.activateScreen(server, roomCode, ip);
      await this.cancelDeletion();
    } else {
      const [storedPhase, countdownEndsAt, howto, teamName] = await Promise.all([
        this.ctx.storage.get<StoredPhase>(PHASE_KEY),
        this.ctx.storage.get<number>(COUNTDOWN_ENDS_AT_KEY),
        this.ctx.storage.get<HowtoMessage>(HOWTO_KEY),
        this.ctx.storage.get<TeamNameMessage>(TEAM_NAME_KEY),
      ]);
      const phase = upgradeStoredPhase(storedPhase);
      const clientId = parseClientId(params.get("client"));
      const now = Date.now();
      const reservations = await this.liveReservations(now);
      const returning =
        params.get("spectator") === "1" ? undefined : this.findReturning(clientId, reservations);
      if (params.get("spectator") === "1") {
        await this.acceptSpectator(server, roomCode, clientId, now);
      } else if (returning !== undefined) {
        // 同じ ID の野次専門の接続や、列に並んだ接続は置き換える。1台のスマホは1つの役だけ
        this.replaceSameClient(clientId, "spectator", "queued");
        if (returning.old !== undefined) this.replacePhone(returning.old);
        if (returning.reservation !== undefined) {
          await this.saveReservations(reservations.filter((r) => r !== returning.reservation));
        }
        this.ctx.acceptWebSocket(server, ["phone"]);
        this.seatPhone(
          server,
          roomCode,
          { phase, countdownEndsAt, howto, teamName },
          returning.joint,
          clientId,
          { returning: true },
        );
      } else {
        this.replaceSameClient(clientId, "spectator");
        const queuedAt = await this.takeQueuePosition(clientId, now);
        this.ctx.acceptWebSocket(server, ["phone"]);
        server.serializeAttachment({
          role: "phone",
          ...(clientId !== undefined && { clientId }),
          queuedAt,
          connectedAt: now,
        } satisfies Attachment);
        // 前に並んでいるスマホから席を渡す。この接続に席が回らなければ、並んで待つ
        await this.admitQueued(roomCode, { phase, countdownEndsAt, howto, teamName }, reservations);
        if (server.deserializeAttachment()?.joint === undefined) {
          const reason = queueReason(phase);
          this.log({ event: "queued", reason, hasClientId: clientId !== undefined, queuedAt });
          send(server, { type: "queued", reason } satisfies QueuedMessage);
          // 野次をプレイ中だけ送れるように、列のスマホにも phase を送る
          const replay = phaseToReplay(phase, countdownEndsAt);
          if (replay !== undefined) send(server, replay);
          await this.scheduleReservationCheck(reservations);
        }
      }
      await this.cancelDeletion();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * 野次専門として受け付ける。同じ ID のスマホのほかの接続（席・列・野次専門）は置き換える。
   * 席を持つ接続を置き換えたら、その席は予約せずに空け、列の前から渡す。
   * 同じ ID の関節の予約と列の位置の予約も消す。野次専門を選んだので、席や列には戻らない
   */
  private async acceptSpectator(
    ws: WebSocket,
    roomCode: string,
    clientId: string | undefined,
    now: number,
  ): Promise<void> {
    const vacated = this.replaceSameClient(clientId, "seated", "queued", "spectator");
    if (clientId !== undefined) {
      const reservations = await this.liveReservations(now);
      const kept = reservations.filter((r) => r.clientId !== clientId);
      if (kept.length !== reservations.length) await this.saveReservations(kept);
      const positions = await this.liveQueueReservations(now);
      const keptPositions = positions.filter((r) => r.clientId !== clientId);
      if (keptPositions.length !== positions.length) {
        await this.saveQueueReservations(keptPositions);
      }
    }
    this.ctx.acceptWebSocket(ws, ["phone"]);
    ws.serializeAttachment({
      role: "phone",
      ...(clientId !== undefined && { clientId }),
      spectator: true,
      connectedAt: now,
    } satisfies Attachment);
    this.log({ event: "spectating", hasClientId: clientId !== undefined });
    send(ws, { type: "spectating" } satisfies SpectatingMessage);
    await this.sendSavedPhase(ws);
    if (vacated) {
      this.broadcastRoom(roomCode);
      await this.admitQueuedFromStorage();
    }
  }

  /**
   * 同じ ID のスマホの、まだ切断を処理していない接続のうち、kinds の役のものを置き換える（4000）。
   * 席を持つ接続を置き換えたら true。その席は予約しない
   */
  private replaceSameClient(clientId: string | undefined, ...kinds: PhoneKind[]): boolean {
    if (clientId === undefined) return false;
    let vacated = false;
    for (const ws of this.ctx.getWebSockets("phone")) {
      if (isDeparted(ws) || phoneAttachment(ws).clientId !== clientId) continue;
      const kind = phoneKind(ws);
      if (!kinds.includes(kind)) continue;
      this.replacePhone(ws);
      if (kind === "seated") vacated = true;
    }
    return vacated;
  }

  /**
   * 参加列に入るスマホの位置（queuedAt）。同じ ID のスマホが列に並んでいれば（開いた接続か、切断を処理していない閉じかけの接続）、
   * その接続を置き換えて位置を引き継ぐ。切れて位置を予約していれば、それを引き継ぐ。どちらも無ければ、列の後ろにつく
   */
  private async takeQueuePosition(clientId: string | undefined, now: number): Promise<number> {
    if (clientId === undefined) return now;
    const old = this.ctx
      .getWebSockets("phone")
      .filter((ws) => !isDeparted(ws) && isQueued(ws) && phoneAttachment(ws).clientId === clientId)
      .sort((a, b) => queuedAttachment(a).queuedAt - queuedAttachment(b).queuedAt)[0];
    if (old !== undefined) {
      this.replacePhone(old);
      return queuedAttachment(old).queuedAt;
    }
    const all = await this.liveQueueReservations(now);
    const reservation = all.find((r) => r.clientId === clientId);
    if (reservation === undefined) return now;
    await this.saveQueueReservations(all.filter((r) => r !== reservation));
    return reservation.queuedAt;
  }

  /**
   * 空いた席を、参加列の前から順に渡す。プレイ中は渡さない。
   * 切れて位置を予約しているだけのスマホは待たず、次のスマホに渡す
   */
  private async admitQueued(
    roomCode: string,
    saved: SavedRoomState,
    reservations?: Reservation[],
  ): Promise<void> {
    if (saved.phase?.phase === "playing") return;
    const queue = this.queuedPhones();
    if (queue.length === 0) return;
    const live = reservations ?? (await this.liveReservations(Date.now()));
    for (const ws of queue) {
      const joint = this.freeJoint(live);
      if (joint === undefined) break;
      const { clientId } = queuedAttachment(ws);
      this.seatPhone(ws, roomCode, saved, joint, clientId, {
        returning: false,
        // 列で待つあいだにメッセージを受け取ったので、接続した時刻はそのまま残す
        connectedAt: queuedAttachment(ws).connectedAt,
      });
      // 遊び方の間に席に入ると、seatPhone が howto を書き換える。次のスマホにはそれを送る
      saved = {
        ...saved,
        howto: (await this.ctx.storage.get<HowtoMessage>(HOWTO_KEY)) ?? saved.howto,
      };
    }
  }

  /** 席が空いたかもしれないときに呼ぶ。保持している phase と howto で、参加列の前から席を渡す */
  private async admitQueuedFromStorage(): Promise<void> {
    if (this.queuedPhones().length === 0) return;
    const roomCode = await this.ctx.storage.get<string>(ROOM_CODE_KEY);
    if (roomCode === undefined || (await this.ctx.storage.get<boolean>(CLOSED_KEY))) return;
    const [storedPhase, countdownEndsAt, howto, teamName] = await Promise.all([
      this.ctx.storage.get<StoredPhase>(PHASE_KEY),
      this.ctx.storage.get<number>(COUNTDOWN_ENDS_AT_KEY),
      this.ctx.storage.get<HowtoMessage>(HOWTO_KEY),
      this.ctx.storage.get<TeamNameMessage>(TEAM_NAME_KEY),
    ]);
    const phase = upgradeStoredPhase(storedPhase);
    await this.admitQueued(roomCode, { phase, countdownEndsAt, howto, teamName });
  }

  /**
   * 参加列に並んでいるスマホがいて、関節の予約があるときは、いちばん早く切れる予約の期限にアラームを置く。
   * 予約が切れて席が空いたら、待たずに列のスマホに渡すため。並んでいなければ置かない（予約は読むときに消す）
   */
  private async scheduleReservationCheck(reservations?: Reservation[]): Promise<void> {
    if (this.queuedPhones().length === 0) return;
    const live = reservations ?? (await this.liveReservations(Date.now()));
    if (live.length === 0) return;
    const expiresAt = Math.min(...live.map((r) => r.expiresAt));
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > expiresAt) await this.ctx.storage.setAlarm(expiresAt);
  }

  /**
   * clientId のスマホが戻ってきたのなら、渡す関節を返す。新しく参加するスマホなら undefined。
   * 古い接続がまだ開いていれば（サーバーがまだ古い接続を閉じていなければ）、その関節を渡し、古い接続を置き換える。
   * 古い接続が無く、期限内の予約があれば、予約していた関節を渡す。
   * ただし、その関節をほかのスマホの開いた接続が持っていれば、予約は無いものとして扱う。
   * 予約も無く、古い接続が閉じかけで、まだ切断を処理していなければ（close がまだ webSocketClose に届いていない）、
   * その関節を渡し、古い接続を置き換える。切断を処理する前なので、予約がまだ無いため
   */
  private findReturning(
    clientId: string | undefined,
    reservations: Reservation[],
  ): { joint: Joint; old?: WebSocket; reservation?: Reservation } | undefined {
    if (clientId === undefined) return undefined;
    const old = this.openPhones().find((ws) => seatedAttachment(ws).clientId === clientId);
    if (old !== undefined) return { joint: phoneJoint(old), old };
    const held = this.phoneJoints();
    const reservation = reservations.find(
      (r) => r.clientId === clientId && !held.includes(r.joint),
    );
    if (reservation !== undefined) return { joint: reservation.joint, reservation };
    // ほかのスマホの開いた接続が持つ関節と、予約されている関節は渡さない
    const reserved = reservations.map((r) => r.joint);
    const closing = this.ctx
      .getWebSockets("phone")
      .filter(
        (ws) =>
          !isDeparted(ws) &&
          phoneKind(ws) === "seated" &&
          phoneAttachment(ws).clientId === clientId &&
          !held.includes(phoneJoint(ws)) &&
          !reserved.includes(phoneJoint(ws)),
      )
      // 同じ ID の閉じかけの接続が2つあれば、新しいほう
      .reduce<WebSocket | undefined>(
        (latest, ws) =>
          latest === undefined ||
          phoneAttachment(ws).connectedAt > phoneAttachment(latest).connectedAt
            ? ws
            : latest,
        undefined,
      );
    if (closing !== undefined) return { joint: phoneJoint(closing), old: closing };
    return undefined;
  }

  /** 新しく参加するスマホに渡す関節。接続中のスマホが持つ関節と、予約されている関節は渡さない */
  private freeJoint(reservations: Reservation[]): Joint | undefined {
    const taken = new Set([...this.phoneJoints(), ...reservations.map((r) => r.joint)]);
    return JOINTS.find((j) => !taken.has(j));
  }

  /**
   * 同じ ID のスマホが新しくつないできたので、古い接続を閉じる。関節は新しい接続にそのまま渡すので、
   * 古い接続の切断は処理しない（予約を作らず、関節の抜けた room も送らない）
   */
  private replacePhone(old: WebSocket): void {
    // 閉じかけの接続は置き換えとして書かない（スクリーンの置き換えと同じ）
    if (old.readyState === WebSocket.OPEN) {
      this.log({ event: "replaced", role: "phone", joint: phoneJoint(old) });
    }
    markDeparted(old);
    try {
      old.close(CLOSE_REPLACED, "replaced");
    } catch {
      // すでに閉じかけの接続は閉じられない。そのまま置き換える
    }
  }

  /** 期限内の予約。期限を過ぎた予約があれば、ストレージから消す */
  private async liveReservations(now: number): Promise<Reservation[]> {
    const all = (await this.ctx.storage.get<Reservation[]>(RESERVATIONS_KEY)) ?? [];
    const live = all.filter((r) => now < r.expiresAt);
    if (live.length !== all.length) await this.saveReservations(live);
    return live;
  }

  private async saveReservations(reservations: Reservation[]): Promise<void> {
    if (reservations.length === 0) {
      await this.ctx.storage.delete(RESERVATIONS_KEY);
    } else {
      await this.ctx.storage.put(RESERVATIONS_KEY, reservations);
    }
  }

  /** 期限内の、参加列の位置の予約。期限を過ぎた予約があれば、ストレージから消す */
  private async liveQueueReservations(now: number): Promise<QueueReservation[]> {
    const all = (await this.ctx.storage.get<QueueReservation[]>(QUEUE_RESERVATIONS_KEY)) ?? [];
    const live = all.filter((r) => now < r.expiresAt);
    if (live.length !== all.length) await this.saveQueueReservations(live);
    return live;
  }

  private async saveQueueReservations(reservations: QueueReservation[]): Promise<void> {
    if (reservations.length === 0) {
      await this.ctx.storage.delete(QUEUE_RESERVATIONS_KEY);
    } else {
      await this.ctx.storage.put(QUEUE_RESERVATIONS_KEY, reservations);
    }
  }

  /**
   * 参加列に並んでいて切れたスマホの位置を、同じ ID のスマホのために QUEUE_RESERVATION_TTL_MS のあいだとっておく。
   * 同じ ID の別の接続が開いていれば、とっておかない
   */
  private async reserveQueuePosition(ws: WebSocket, clientId: string, queuedAt: number) {
    const others = this.openSockets(ws, "phone");
    if (others.some((other) => phoneAttachment(other).clientId === clientId)) return;
    const now = Date.now();
    const reservations = (await this.liveQueueReservations(now)).filter(
      (r) => r.clientId !== clientId,
    );
    reservations.push({ clientId, queuedAt, expiresAt: now + QUEUE_RESERVATION_TTL_MS });
    await this.saveQueueReservations(reservations);
    this.log({ event: "queue-reserved" });
  }

  /**
   * 切れたスマホの関節を、同じ ID のスマホのために RESERVATION_TTL_MS のあいだとっておく。
   * 同じ ID の別の接続が開いていれば、とっておかない。
   * 置き換えた古い接続は、attachment の departed で depart が止めるので、ここには来ないはずだが、念のため。
   * ほかの開いた接続がその関節を持っていても、とっておかない（切断の処理が遅れ、先に別のスマホが入ったとき）
   */
  private async reserve(ws: WebSocket, clientId: string, joint: Joint): Promise<void> {
    const others = this.openPhones(ws);
    if (others.some((other) => phoneAttachment(other).clientId === clientId)) return;
    if (others.some((other) => phoneJoint(other) === joint)) return;
    const now = Date.now();
    const reservations = (await this.liveReservations(now)).filter((r) => r.clientId !== clientId);
    reservations.push({ clientId, joint, expiresAt: now + RESERVATION_TTL_MS });
    await this.saveReservations(reservations);
    this.log({ event: "reserved", joint });
    await this.scheduleReservationCheck(reservations);
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // 形の違うメッセージでも、届いたなら接続は生きている
    this.lastMessageAt.set(ws, Date.now());
    if (isDeparted(ws)) return;
    const attachment = ws.deserializeAttachment() as Attachment | null;
    // 閉じかけの接続から届いたものは捨てる。置き換えた古いスクリーンが新しいスクリーンの状態を上書きしたり、
    // タイムアウトで関節を空けたスマホの入力が、その関節に入った別のスマホの入力と重なったりしないように。
    // ただし leave は受け付ける。抜けるを押した直後にタブを閉じても、関節を予約しないように
    if (ws.readyState !== WebSocket.OPEN) {
      if (
        attachment?.role === "phone" &&
        parseMessage(PhoneToServerMessage, message)?.type === "leave"
      ) {
        await this.leave(ws, attachment.joint);
      }
      return;
    }
    if (attachment?.role === "phone" && attachment.joint !== undefined) {
      await this.receiveFromPhone(ws, attachment.joint, message);
    } else if (attachment?.role === "phone" && attachment.queuedAt !== undefined) {
      await this.receiveFromQueued(ws, message);
    } else if (attachment?.role === "phone") {
      await this.receiveFromSpectator(ws, message);
    } else if (attachment?.role === "screen") {
      if (attachment.pending) await this.authenticateScreen(ws, attachment, message);
      else await this.receiveFromScreen(attachment, message);
    }
  }

  private authenticateScreen(
    ws: WebSocket,
    attachment: ScreenAttachment,
    message: string | ArrayBuffer,
  ): Promise<void> {
    // ハッシュの計算中に、同じ接続の次のメッセージが処理されないようにする
    return this.ctx.blockConcurrencyWhile(async () => {
      const auth = parseMessage(AuthMessage, message);
      if (auth !== undefined) {
        const [hash, roomCode, providedHash] = await Promise.all([
          this.ctx.storage.get<ArrayBuffer>(SCREEN_TOKEN_HASH_KEY),
          this.ctx.storage.get<string>(ROOM_CODE_KEY),
          hashScreenToken(auth.token),
        ]);
        if (
          roomCode !== undefined &&
          hash !== undefined &&
          workerSubtleCrypto.timingSafeEqual(hash, providedHash)
        ) {
          await this.activateScreen(ws, roomCode, attachment.ip);
          return;
        }
      }
      this.reject(ws, "not-owner");
      await this.handleClose(ws);
    });
  }

  private async receiveFromPhone(
    ws: WebSocket,
    joint: Joint,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const received = parseMessage(PhoneToServerMessage, message);
    if (received === undefined) return;
    // joint はサーバーが付ける。スマホは担当を偽れない
    switch (received.type) {
      case "tilt":
        this.sendToScreens({ ...received, joint } satisfies RelayedTiltMessage);
        break;
      case "pong":
        this.sendToScreens({ ...received, joint } satisfies RelayedPongMessage);
        break;
      case "start":
      case "retry":
      case "ready":
        this.sendToScreens({ type: received.type, joint });
        break;
      case "set-team-name": {
        const phase = upgradeStoredPhase(await this.ctx.storage.get<StoredPhase>(PHASE_KEY));
        if (phase === undefined || phase.phase === "lobby") {
          this.sendToScreens({ ...received, joint });
        }
        break;
      }
      case "leave":
        await this.leave(ws, joint);
        break;
      case "heartbeat":
        // HEARTBEAT と1文字でも違う形はランタイムが返さず、ここに届く。受信した時刻は上で記録した
        break;
    }
  }

  /** 参加列に並んでいるスマホから届いたもの。受け付けるのは leave・spectate・heckle・throw だけで、ほかは捨てる */
  private async receiveFromQueued(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const received = parseMessage(PhoneToServerMessage, message);
    if (received?.type === "leave") {
      await this.leave(ws, undefined);
    } else if (received?.type === "heckle") {
      await this.heckle(ws, received);
    } else if (received?.type === "throw") {
      await this.throwBall(ws);
    } else if (received?.type === "spectate") {
      // 参加列を抜けて、野次専門になる。列の位置はとっておかない
      const { queuedAt: _, ...rest } = queuedAttachment(ws);
      ws.serializeAttachment({ ...rest, spectator: true } satisfies Attachment);
      this.log({ event: "spectating", hasClientId: rest.clientId !== undefined, fromQueue: true });
      send(ws, { type: "spectating" } satisfies SpectatingMessage);
      await this.sendSavedPhase(ws);
    }
  }

  /** 野次専門のスマホから届いたもの。受け付けるのは leave・join-queue・heckle・throw だけで、ほかは捨てる */
  private async receiveFromSpectator(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const received = parseMessage(PhoneToServerMessage, message);
    const type = received?.type;
    if (type === "leave") {
      await this.leave(ws, undefined);
    } else if (received?.type === "heckle") {
      await this.heckle(ws, received);
    } else if (received?.type === "throw") {
      await this.throwBall(ws);
    } else if (type === "join-queue") {
      // 参加列の後ろにつく。席が空いていて列に誰もいなければ、そのまま席に入る
      const { spectator: _, ...rest } = spectatorAttachment(ws);
      const queuedAt = Date.now();
      ws.serializeAttachment({ ...rest, queuedAt } satisfies Attachment);
      await this.admitQueuedFromStorage();
      if (isQueued(ws)) {
        const phase = upgradeStoredPhase(await this.ctx.storage.get<StoredPhase>(PHASE_KEY));
        const reason = queueReason(phase);
        this.log({ event: "queued", reason, hasClientId: rest.clientId !== undefined, queuedAt });
        send(ws, { type: "queued", reason } satisfies QueuedMessage);
        await this.sendSavedPhase(ws);
        await this.scheduleReservationCheck();
      }
    }
  }

  /**
   * 野次のスタンプを、スクリーンに中継する。誰が送ったかは付けない。
   * 送れるのはプレイ中（カウントダウンが終わってから）だけ。同じ接続から HECKLE_SERVER_INTERVAL_MS より短い間隔で届いたものは捨てる
   */
  private async heckle(ws: WebSocket, message: HeckleMessage): Promise<void> {
    const now = Date.now();
    const last = this.lastHeckleAt.get(ws);
    if (last !== undefined && now - last < HECKLE_SERVER_INTERVAL_MS) return;
    const [storedPhase, countdownEndsAt] = await Promise.all([
      this.ctx.storage.get<StoredPhase>(PHASE_KEY),
      this.ctx.storage.get<number>(COUNTDOWN_ENDS_AT_KEY),
    ]);
    if (upgradeStoredPhase(storedPhase)?.phase !== "playing") return;
    if (countdownEndsAt !== undefined && now < countdownEndsAt) return;
    this.lastHeckleAt.set(ws, now);
    this.sendToScreens({ type: "heckle", stamp: message.stamp } satisfies HeckleMessage);
  }

  /**
   * 野次の玉を、スクリーンに中継する。誰が投げたかは付けない。投げられるのは、保持している phase が
   * 玉ありの playing で、カウントダウンが終わってから。同じ接続から THROW_SERVER_INTERVAL_MS より短い間隔で届いたものは捨てる
   */
  private async throwBall(ws: WebSocket): Promise<void> {
    const now = Date.now();
    const last = this.lastThrowAt.get(ws);
    if (last !== undefined && now - last < THROW_SERVER_INTERVAL_MS) return;
    const [storedPhase, countdownEndsAt] = await Promise.all([
      this.ctx.storage.get<StoredPhase>(PHASE_KEY),
      this.ctx.storage.get<number>(COUNTDOWN_ENDS_AT_KEY),
    ]);
    const phase = upgradeStoredPhase(storedPhase);
    if (phase?.phase !== "playing" || phase.balls !== true) return;
    if (countdownEndsAt !== undefined && now < countdownEndsAt) return;
    this.lastThrowAt.set(ws, now);
    this.sendToScreens({ type: "throw" } satisfies ThrowMessage);
  }

  /** 保持している phase を送る。カウントダウンの残りは計算し直す */
  private async sendSavedPhase(ws: WebSocket): Promise<void> {
    const [storedPhase, countdownEndsAt] = await Promise.all([
      this.ctx.storage.get<StoredPhase>(PHASE_KEY),
      this.ctx.storage.get<number>(COUNTDOWN_ENDS_AT_KEY),
    ]);
    const replay = phaseToReplay(upgradeStoredPhase(storedPhase), countdownEndsAt);
    if (replay !== undefined) send(ws, replay);
  }

  /** 抜けるを受け付ける。joint が無いのは、参加列に並んでいたか、野次専門のスマホ。位置を予約しない */
  private async leave(ws: WebSocket, joint: Joint | undefined): Promise<void> {
    // あとの切断処理で関節や列の位置を予約しない
    markDeparted(ws);
    this.log({ event: "left", ...(joint !== undefined ? { joint } : { kind: phoneKind(ws) }) });
    if (joint !== undefined) {
      const roomCode = await this.ctx.storage.get<string>(ROOM_CODE_KEY);
      // 閉じかけの接続の関節は、切断を処理する前でも新しいスマホに渡ることがある。そのときは空いていない
      const vacated = this.phoneJoints(ws).includes(joint) ? undefined : joint;
      if (roomCode !== undefined) this.broadcastRoom(roomCode, ws, vacated);
    }
    send(ws, { type: "left" } satisfies LeftMessage);
    try {
      ws.close(LEFT_CODE, "left");
    } catch {
      /* 閉じかけの接続 */
    }
    if (joint !== undefined) await this.admitQueuedFromStorage();
    if (this.openSockets(ws).length === 0) await this.scheduleDeletion(Date.now());
  }

  private async receiveFromScreen(
    attachment: ScreenAttachment,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const received = parseMessage(ScreenToServerMessage, message);
    if (received === undefined) return;
    switch (received.type) {
      case "close-room":
        await this.closeRoom();
        break;
      case "phase":
        await this.receivePhase(attachment, received);
        break;
      case "howto":
        void this.ctx.storage.put(HOWTO_KEY, received);
        this.sendToPhones(received);
        break;
      case "team-name":
        void this.ctx.storage.put(TEAM_NAME_KEY, received);
        this.sendToPhones(received);
        break;
      case "status":
        this.sendToPhones(received);
        break;
      case "ping": {
        // 宛先の関節のスマホがいなければ捨てる
        const target = this.openPhones().find((ws) => phoneJoint(ws) === received.joint);
        if (target !== undefined) send(target, received);
        break;
      }
      case "auth":
      case "heartbeat":
        break;
    }
  }

  private async receivePhase(attachment: ScreenAttachment, phase: PhaseMessage): Promise<void> {
    const now = Date.now();
    const play = await this.ctx.storage.get<Play>(PLAY_KEY);
    if (phase.phase === "playing" && phase.countdown !== undefined) {
      const goAt = now + phase.countdown.remainingMs;
      const seated = this.phoneJoints();
      void this.ctx.storage.put(COUNTDOWN_ENDS_AT_KEY, goAt);
      // 予約だけの関節は数えない。スクリーンも、4台がつながっているときだけ始める。
      // 予約だけの関節は、デバッグのキーボードで動かせるため
      void this.ctx.storage.put(PLAY_KEY, {
        goAt,
        mode: phase.mode,
        input: phase.input,
        fullAtStart: JOINTS.every((joint) => seated.includes(joint)),
      } satisfies Play);
      void this.ctx.storage.delete(RANKING_REPLY_KEY);
    } else {
      void this.ctx.storage.delete(COUNTDOWN_ENDS_AT_KEY);
      if (phase.phase !== "result") {
        void this.ctx.storage.delete(PLAY_KEY);
        void this.ctx.storage.delete(RANKING_REPLY_KEY);
      } else if (play !== undefined && !play.ended) {
        // input gate が効くストレージ処理の間に終了を記録し、次の result を重複として扱う
        void this.ctx.storage.put(PLAY_KEY, { ...play, ended: true } satisfies Play);
      }
    }
    const goal =
      phase.phase === "result" && phase.result.outcome === "goal" ? phase.result : undefined;
    const teamName =
      goal === undefined ? undefined : await this.ctx.storage.get<TeamNameMessage>(TEAM_NAME_KEY);

    // プレイ中の参加を断るためと、あとから接続した人に送るために保持する。
    // put を待たずに送る。送信は書き込みが確定するまで止められ（output gate）、次のメッセージより先に中継される
    void this.ctx.storage.put(PHASE_KEY, phase);
    void this.ctx.storage.delete(HOWTO_KEY);
    this.log({ event: "phase", phase: phase.phase });
    this.sendToPhones(phase);
    await this.onPhaseForQueue(phase);
    // 野次をプレイ中だけ送れるように、列と野次専門のスマホにも送る
    for (const phone of this.watchingPhones()) send(phone, phase);
    if (goal !== undefined) await this.saveRanking(attachment, play, goal, teamName?.name, now);
  }

  private async saveRanking(
    { connectedAt, ip }: ScreenAttachment,
    play: Play | undefined,
    result: Extract<PlayResult, { outcome: "goal" }>,
    teamName: string | undefined,
    now: number,
  ): Promise<void> {
    const judged = judgeRanking({ play, result, teamName, now, screenConnectedAt: connectedAt });
    const { elapsedMs } = judged;
    const reject = (reason: RankingRejectReason) => {
      this.log({
        event: "ranking-rejected",
        reason,
        mode: play?.mode,
        input: play?.input,
        timeMs: result.timeMs,
        elapsedMs,
      });
      this.replyRanking({ type: "ranking-rejected", timeMs: result.timeMs, reason });
    };
    if (!judged.ok) return reject(judged.reason);
    if (!(await this.env.RANKING_RATE_LIMIT.limit({ key: ip ?? "unknown" })).success) {
      return reject("too-many-requests");
    }
    const { mode, input, timeMs } = judged.request;
    try {
      const { boards } = await this.ctx.exports.Ranking.getByName(RANKING_OBJECT_NAME).submit(
        judged.request,
      );
      this.log({
        event: "ranking-saved",
        mode,
        input,
        timeMs,
        rank: boards.all.entry?.rank,
        elapsedMs,
      });
      const aiTimeMs = theoryTimeMs(mode);
      if (aiTimeMs !== undefined && timeMs < aiTimeMs) {
        this.log({ event: "ranking-faster-than-ai", mode, input, timeMs, aiTimeMs });
      }
      this.replyRanking({ type: "ranking-saved", timeMs: result.timeMs, boards });
    } catch (error) {
      console.error({ roomCode: this.ctx.id.name, event: "error", where: "ranking", error });
      this.replyRanking({ type: "ranking-rejected", timeMs: result.timeMs, reason: "error" });
    }
  }

  /**
   * ゴールへの返事を、いまのスクリーンに送り、つなぎ直したスクリーンのためにとっておく。
   * RPC を待つあいだにスクリーンがつなぎ直していても、新しい接続に届くように、result を送ってきた接続ではなく、いまのスクリーンに送る
   */
  private replyRanking(reply: RankingReply): void {
    void this.ctx.storage.put(RANKING_REPLY_KEY, reply);
    this.sendToScreens(reply);
  }

  /**
   * phase が変わったときの参加列。プレイ中でなくなったら、空いた席を前から渡す。
   * 残ったスマホには、待っている理由（満員かプレイ中か）を送り直す
   */
  private async onPhaseForQueue(phase: PhaseMessage): Promise<void> {
    if (this.queuedPhones().length === 0) return;
    const roomCode = await this.ctx.storage.get<string>(ROOM_CODE_KEY);
    if (roomCode === undefined) return;
    // 受け取った phase は put を待たずに使う。howto は phase で消したので無い
    const teamName = await this.ctx.storage.get<TeamNameMessage>(TEAM_NAME_KEY);
    await this.admitQueued(roomCode, {
      phase,
      countdownEndsAt: undefined,
      howto: undefined,
      teamName,
    });
    const message = { type: "queued", reason: queueReason(phase) } satisfies QueuedMessage;
    for (const ws of this.queuedPhones()) send(ws, message);
  }

  /** 終了を永続化してから通知する。切断の処理で席の予約を作らせない。 */
  private async closeRoom(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.ctx.storage.put(CLOSED_KEY, true);
      await this.ctx.storage.delete([
        PHASE_KEY,
        PLAY_KEY,
        RANKING_REPLY_KEY,
        HOWTO_KEY,
        TEAM_NAME_KEY,
        RESERVATIONS_KEY,
        QUEUE_RESERVATIONS_KEY,
        DELETE_AT_KEY,
      ]);
      await this.ctx.storage.deleteAlarm();
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as Attachment | null;
        markDeparted(ws);
        if (attachment?.role !== "screen" || !attachment.pending) send(ws, { type: "room-closed" });
        try {
          ws.close(ROOM_CLOSED_CODE, "room-closed");
        } catch {
          /* 閉じかけの接続 */
        }
      }
      this.log({ event: "room-closed" });
    });
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    this.log({ event: "closed", ...socketFields(ws), code, reason, wasClean });
    await this.handleClose(ws);
  }

  override webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error({
      event: "error",
      roomCode: this.ctx.id.name,
      ...socketFields(ws),
      error: String(error),
    });
    return this.handleClose(ws);
  }

  private async handleClose(ws: WebSocket): Promise<void> {
    if (!(await this.depart(ws))) return;
    if (this.openSockets(ws).length === 0) await this.scheduleDeletion(Date.now());
  }

  /**
   * 1つのアラームで、3つの仕事をする。
   * 接続があるあいだは、いちばん古い接続が期限を迎える時刻に起きて、切れた接続を閉じる。
   * ハートビートが5秒ごとに届くので、起きるのはおよそ10〜15秒ごと。5秒ごとに調べるより、リクエストと起きている時間が減る。
   * 参加列に並んでいるスマホがいれば、関節の予約が切れる時刻にも起きて、空いた席を渡す。
   * 誰もいなくなったら、DELETE_AT_KEY の時刻にルームを消す
   */
  override async alarm(): Promise<void> {
    if (await this.ctx.storage.get<boolean>(CLOSED_KEY)) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const now = Date.now();
    const nextCheckAt = await this.closeStaleSockets(now);
    // 関節の予約が切れていれば、参加列のスマホに席を渡す
    await this.admitQueuedFromStorage();
    if (nextCheckAt !== undefined) {
      await this.ctx.storage.setAlarm(Math.max(nextCheckAt, now + MIN_STALE_CHECK_INTERVAL_MS));
      await this.scheduleReservationCheck();
      return;
    }
    const deleteAt = await this.ctx.storage.get<number>(DELETE_AT_KEY);
    if (deleteAt !== undefined && deleteAt <= now) {
      // ルームコードと phase も消え、同じコードでまたルームを作れるようになる。
      // deleteAll がアラームも消すかは互換性の日付で変わるので、先に消しておく
      this.log({ event: "deleted" });
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    // 消す時刻の前に起きたときは、その時刻にアラームを置き直す。
    // 切れた接続を閉じて誰もいなくなったときは、ここから ROOM_TTL_MS 後に消す
    await this.scheduleDeletion(now);
  }

  /**
   * ハートビートもメッセージも HEARTBEAT_TIMEOUT_MS のあいだ届いていない接続を閉じ、切断として扱う。
   * 照合待ちのスクリーンは、ハートビートで照合の猶予が延びないよう、接続した時刻から数える。
   *
   * 最後に届いた時刻は、次の3つのうち最も新しいもの。
   * - ハートビート：ランタイムが接続ごとに覚えている。休止から戻っても残る
   * - メッセージ：メモリだけに置いている。休止から戻ると分からない
   * - 接続した時刻：attachment に置いている。接続した直後の接続を閉じないための猶予
   *
   * メモリの時刻が消えるのは、休止や追い出しで Durable Object が作り直されたとき。
   * そのときも、決まりどおりにハートビートを送っているクライアントは、ハートビートの時刻で生きていると分かる。
   * 休止から戻った時刻を猶予の起点にすることもできるが、それはしない。
   * 休止と復帰が繰り返されると、切れた接続をいつまでも閉じられなくなるため
   *
   * @returns 残った接続のうち、いちばん早く期限を迎える時刻。接続が残らなければ undefined
   */
  private async closeStaleSockets(now: number): Promise<number | undefined> {
    let nextCheckAt: number | undefined;
    for (const ws of this.openSockets()) {
      const attachment = ws.deserializeAttachment() as Attachment | null;
      const connectedAt = attachment?.connectedAt ?? 0;
      const lastSeenAt =
        attachment?.role === "screen" && attachment.pending
          ? connectedAt
          : Math.max(
              this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0,
              this.lastMessageAt.get(ws) ?? 0,
              connectedAt,
            );
      const expiresAt = lastSeenAt + HEARTBEAT_TIMEOUT_MS;
      if (now < expiresAt) {
        nextCheckAt = Math.min(nextCheckAt ?? expiresAt, expiresAt);
        continue;
      }
      this.log({ event: "timeout", ...socketFields(ws), idleMs: now - lastSeenAt });
      try {
        ws.close(CLOSE_TIMEOUT, "timeout");
      } catch {
        // すでに閉じかけの接続は閉じられない。切断の処理だけをする
      }
      // 切れた接続からは close が返ってこないことがあるので、webSocketClose を待たずに切断として扱う
      await this.depart(ws);
    }
    return nextCheckAt;
  }

  /**
   * 切断を処理する。スマホなら関節を空け、参加者が変わったことを知らせる。
   * ID のあるスマホなら、関節を予約しておく。すでに処理していれば false
   */
  private async depart(ws: WebSocket): Promise<boolean> {
    // エラーと close の両方が届いても、room を2回送らない
    if (isDeparted(ws)) return false;
    markDeparted(ws);
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (attachment?.role === "phone" && attachment.queuedAt !== undefined) {
      if (attachment.clientId !== undefined) {
        await this.reserveQueuePosition(ws, attachment.clientId, attachment.queuedAt);
      }
    } else if (attachment?.role === "phone" && attachment.joint !== undefined) {
      if (attachment.clientId !== undefined) {
        await this.reserve(ws, attachment.clientId, attachment.joint);
      }
      const roomCode = await this.ctx.storage.get<string>(ROOM_CODE_KEY);
      if (roomCode !== undefined) this.broadcastRoom(roomCode, ws);
      // ID の無いスマホの関節は、予約せずにすぐ空く
      await this.admitQueuedFromStorage();
    }
    return true;
  }

  /**
   * 誰もいないルームを、now から ROOM_TTL_MS 後に消す。すでに予定があれば、その時刻のまま変えない。
   * 消したあとのルームには、アラームを置かない
   */
  private async scheduleDeletion(now: number): Promise<void> {
    if ((await this.ctx.storage.get<string>(ROOM_CODE_KEY)) === undefined) return;
    let deleteAt = await this.ctx.storage.get<number>(DELETE_AT_KEY);
    if (deleteAt === undefined) {
      deleteAt = now + ROOM_TTL_MS;
      await this.ctx.storage.put(DELETE_AT_KEY, deleteAt);
    }
    await this.ctx.storage.setAlarm(deleteAt);
  }

  /** 接続を受け付けたときに呼ぶ。ルームを消す予定を取り消し、切れた接続を調べ始める */
  private async cancelDeletion(): Promise<void> {
    if ((await this.ctx.storage.get<number>(DELETE_AT_KEY)) !== undefined) {
      await this.ctx.storage.delete(DELETE_AT_KEY);
    }
    // 接続があるあいだのアラームは、alarm() が次を決める。それより遅いアラーム（消す予定）だけを早める
    // 新しい接続は、接続してから HEARTBEAT_TIMEOUT_MS は閉じないので、そのときに調べればよい
    const next = Date.now() + HEARTBEAT_TIMEOUT_MS;
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > next) await this.ctx.storage.setAlarm(next);
  }

  private async activateScreen(
    ws: WebSocket,
    roomCode: string,
    ip: string | undefined,
  ): Promise<void> {
    const [storedPhase, rankingReply] = await Promise.all([
      this.ctx.storage.get<StoredPhase>(PHASE_KEY),
      this.ctx.storage.get<RankingReply>(RANKING_REPLY_KEY),
    ]);
    const phase = upgradeStoredPhase(storedPhase);
    if (ws.readyState !== WebSocket.OPEN || isDeparted(ws)) return;
    // 回線が切れた直後につなぎ直せるように、確かめ済みの古い接続を置き換える
    for (const old of this.ctx.getWebSockets("screen")) {
      if (!isScreen(old)) continue;
      // 閉じかけの接続も返るので、開いているものを置き換えたときだけ書く
      if (old.readyState === WebSocket.OPEN) this.log({ event: "replaced", role: "screen" });
      markDeparted(old);
      try {
        old.close(CLOSE_REPLACED, "replaced");
      } catch {
        // すでに閉じかけの接続は閉じられない。そのまま置き換える
      }
    }
    ws.serializeAttachment({ role: "screen", connectedAt: Date.now(), ip } satisfies Attachment);
    this.log({ event: "connected", role: "screen" });
    send(ws, this.roomMessage(roomCode));
    if (phase !== undefined) send(ws, phase);
    // 結果のあいだにつなぎ直したスクリーンには、最後のゴールへの返事も送り直す
    if (phase?.phase === "result" && rankingReply !== undefined) send(ws, rankingReply);
  }

  /**
   * 受け付けた接続（acceptWebSocket 済み）に関節を渡す。参加列から席に入るときも使う。
   * 保存済みの phase・howto・team-name があれば、joined のあとにこの順で送る。
   * returning は、予約か置き換えで、同じ ID のスマホに関節を返したとき true。
   * connectedAt を省くと、いまの時刻にする
   */
  private seatPhone(
    ws: WebSocket,
    roomCode: string,
    { phase, countdownEndsAt, howto, teamName }: SavedRoomState,
    joint: Joint,
    clientId: string | undefined,
    { returning, connectedAt = Date.now() }: { returning: boolean; connectedAt?: number },
  ): void {
    ws.serializeAttachment({
      role: "phone",
      joint,
      ...(clientId !== undefined && { clientId }),
      connectedAt,
    } satisfies Attachment);
    // ID そのものは書かない。付いていたかと、予約か置き換えで関節を取り戻したかだけを書く
    this.log({
      event: "connected",
      role: "phone",
      joint,
      hasClientId: clientId !== undefined,
      returning,
    });
    send(ws, { type: "joined", joint } satisfies JoinedMessage);
    const replay = phaseToReplay(phase, countdownEndsAt);
    if (replay !== undefined) send(ws, replay);
    if (howto !== undefined) {
      // 前の人が押した準備OK を、新しく席に入った人に引き継がない。スクリーンは、席に入ったのが同じスマホか分からない
      if (!returning && howto.ready.includes(joint)) {
        const ready = howto.ready.filter((j) => j !== joint);
        const updated = { ...howto, ready } satisfies HowtoMessage;
        void this.ctx.storage.put(HOWTO_KEY, updated);
        this.sendToScreens(updated);
        send(ws, updated);
      } else {
        send(ws, howto);
      }
    }
    if (teamName !== undefined) send(ws, teamName);
    // 置き換えのときは関節が変わらないが、新しい接続に room を届けるために送る
    this.broadcastRoom(roomCode);
  }

  /** 受け付けた接続に理由を送って閉じる */
  private reject(ws: WebSocket, reason: RejectedMessage["reason"]): void {
    this.log({ event: "rejected", reason });
    send(ws, { type: "rejected", reason } satisfies RejectedMessage);
    try {
      ws.close(CLOSE_REJECTED, reason);
    } catch {
      // トークンの照合を待つあいだに閉じた接続には送れない
    }
  }

  /** 参加者が変わったことを、スクリーンと、関節を持つすべてのスマホに知らせる。列と野次専門のスマホには送らない */
  private broadcastRoom(roomCode: string, closing?: WebSocket, vacated?: Joint): void {
    const message = this.roomMessage(roomCode, closing, vacated);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== closing && (isScreen(ws) || phoneKind(ws) === "seated")) send(ws, message);
    }
  }

  private roomMessage(roomCode: string, closing?: WebSocket, vacated?: Joint): RoomMessage {
    const joints = this.phoneJoints(closing);
    return {
      type: "room",
      roomCode,
      joints: JOINTS.filter((j) => joints.includes(j)),
      ...(vacated !== undefined && { vacated }),
    };
  }

  /** 接続中のスマホが担当する関節。閉じかけ・閉じた接続と、departed の接続は除く */
  private phoneJoints(closing?: WebSocket): Joint[] {
    return this.openPhones(closing).map(phoneJoint);
  }

  /** 関節を持つ、接続中のスマホ。閉じかけ・閉じた接続と、departed の接続、列と野次専門のスマホは除く */
  private openPhones(closing?: WebSocket): WebSocket[] {
    return this.openSockets(closing, "phone").filter((ws) => phoneKind(ws) === "seated");
  }

  /** 参加列に並んでいるか野次専門の、接続中のスマホ */
  private watchingPhones(): WebSocket[] {
    return this.openSockets(undefined, "phone").filter((ws) => phoneKind(ws) !== "seated");
  }

  /** 参加列に並んでいる、接続中のスマホ。前（queuedAt が小さい順）から並べる */
  private queuedPhones(): WebSocket[] {
    return this.openSockets(undefined, "phone")
      .filter(isQueued)
      .sort((a, b) => queuedAttachment(a).queuedAt - queuedAttachment(b).queuedAt);
  }

  /** 接続中のスクリーンとスマホ。閉じかけ・閉じた接続と、departed の接続は除く */
  private openSockets(closing?: WebSocket, tag?: Attachment["role"]): WebSocket[] {
    return this.ctx
      .getWebSockets(tag)
      .filter((ws) => ws !== closing && ws.readyState === WebSocket.OPEN && !isDeparted(ws));
  }

  /**
   * 出来事を1件、ログに書く。項目で絞り込めるように、オブジェクトで書く（設計の「ログ」）。
   * tilt と pong の中継では呼ばない。毎秒100件を超え、ログの1日の上限に響く
   */
  private log(fields: { event: string } & Record<string, unknown>): void {
    // getByName で作ったので、名前はルームコード
    console.log({ roomCode: this.ctx.id.name, ...fields });
  }

  private sendToScreens(message: ServerToScreenMessage): void {
    for (const ws of this.ctx.getWebSockets("screen")) {
      if (isScreen(ws)) send(ws, message);
    }
  }

  private sendToPhones(message: ServerToPhoneMessage): void {
    for (const ws of this.openPhones()) send(ws, message);
  }
}

/** 切断を処理し終えたか、置き換えた接続か。attachment に書くので、休止から戻っても分かる */
function isDeparted(ws: WebSocket): boolean {
  return (ws.deserializeAttachment() as Attachment | null)?.departed === true;
}

function markDeparted(ws: WebSocket): void {
  const attachment = ws.deserializeAttachment() as Attachment | null;
  if (attachment !== null) ws.serializeAttachment({ ...attachment, departed: true });
}

function phoneAttachment(ws: WebSocket): Attachment & { role: "phone" } {
  return ws.deserializeAttachment() as Attachment & { role: "phone" };
}

function seatedAttachment(ws: WebSocket): SeatedAttachment {
  return ws.deserializeAttachment() as SeatedAttachment;
}

function queuedAttachment(ws: WebSocket): QueuedAttachment {
  return ws.deserializeAttachment() as QueuedAttachment;
}

function spectatorAttachment(ws: WebSocket): SpectatorAttachment {
  return ws.deserializeAttachment() as SpectatorAttachment;
}

/** スマホの役。seated は関節を持つ、queued は参加列に並んでいる、spectator は野次専門 */
type PhoneKind = "seated" | "queued" | "spectator";

function phoneKind(ws: WebSocket): PhoneKind {
  const attachment = phoneAttachment(ws);
  if (attachment.joint !== undefined) return "seated";
  return attachment.queuedAt !== undefined ? "queued" : "spectator";
}

function isScreen(ws: WebSocket): boolean {
  const attachment = ws.deserializeAttachment() as Attachment | null;
  return attachment?.role === "screen" && !attachment.pending && !attachment.departed;
}

function hashScreenToken(token: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
}

/** 参加列に並んでいるスマホの接続か */
function isQueued(ws: WebSocket): boolean {
  const attachment = ws.deserializeAttachment() as Attachment | null;
  return attachment?.role === "phone" && attachment.queuedAt !== undefined;
}

/**
 * あとからつないだスマホに送り直す phase。カウントダウンの残りは、保存した終了時刻から計算し直す。
 * 残りが無ければ、countdown を省いた playing にする
 */
function phaseToReplay(
  phase: PhaseMessage | undefined,
  countdownEndsAt: number | undefined,
): PhaseMessage | undefined {
  if (phase?.phase !== "playing" || phase.countdown === undefined) return phase;
  const remaining = (countdownEndsAt ?? 0) - Date.now();
  return remaining > 0
    ? { ...phase, countdown: { ...phase.countdown, remainingMs: Math.round(remaining) } }
    : {
        type: "phase",
        phase: "playing",
        mode: phase.mode,
        input: phase.input,
        ...(phase.balls === undefined ? {} : { balls: phase.balls }),
      };
}

/** 参加列で待っている理由。プレイ中（カウントダウンを含む）なら playing、それ以外は満員なので full */
function queueReason(phase: PhaseMessage | undefined): QueuedMessage["reason"] {
  return phase?.phase === "playing" ? "playing" : "full";
}

/** ログに書く、接続の役割と関節 */
function socketFields(ws: WebSocket): {
  role?: Attachment["role"];
  pending?: true;
  joint?: Joint;
  kind?: PhoneKind;
} {
  const attachment = ws.deserializeAttachment() as Attachment | null;
  if (attachment === null) return {};
  // 照合待ちの接続を、本物のスクリーンの切断と読み違えないように
  if (attachment.role === "screen") {
    return attachment.pending ? { role: "screen", pending: true } : { role: "screen" };
  }
  return attachment.joint !== undefined
    ? { role: "phone", joint: attachment.joint }
    : { role: "phone", kind: attachment.queuedAt !== undefined ? "queued" : "spectator" };
}

/** 関節を持つスマホの関節。参加列のスマホには使わない */
function phoneJoint(ws: WebSocket): Joint {
  return seatedAttachment(ws).joint;
}

/** 接続の URL の client。形が合わなければ、付いていないものとして扱う */
function parseClientId(value: string | null): string | undefined {
  return value !== null && CLIENT_ID_PATTERN.test(value) ? value : undefined;
}

function send(ws: WebSocket, message: object): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // 閉じかけの接続には送れない。次の room で状態がそろうので無視する
  }
}
