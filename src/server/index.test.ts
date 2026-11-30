import { afterEach, describe, expect, inject, test } from "vite-plus/test";
import * as v from "valibot";
import type { CreateRoomResponse } from "../shared/api.ts";
import { PhaseMessage } from "../shared/messages.ts";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, isRoomCode } from "../shared/room.ts";

// src/server/test-server.ts が立てた開発サーバーに、HTTP と WebSocket でつないで確かめる
const serverUrl = inject("serverUrl");

/** メッセージが届くのを待つ時間 */
const TIMEOUT = 3000;

/** GET と WebSocket の接続の上限。cloudflare.config.ts の値とそろえる */
const GET_LIMIT = 20;
const WS_LIMIT = 60;

// Node.js の WebSocket は2つめの引数でヘッダーを付けられる（ブラウザには無い）
const NodeWebSocket = WebSocket as unknown as new (
  url: URL,
  init: { headers: Record<string, string> },
) => WebSocket;

/** テストで開いた接続。テストが失敗しても、終わったら閉じる */
const openClients = new Set<Client>();
afterEach(() => {
  // 閉じるのを待たない。サーバーから閉じた接続は、開発サーバーでは close が届くのが遅いため
  for (const client of openClients) client.dispose();
  openClients.clear();
});

/** WebSocket の接続。届いたメッセージを順に取り出せる */
class Client {
  private readonly ws: WebSocket;
  private readonly received: unknown[] = [];
  private waiting: ((message: unknown) => void) | undefined;
  /** 閉じられたときの close コード */
  readonly closed: Promise<number>;
  /** つながったか。開く前に error になるか閉じたら false */
  readonly opened: Promise<boolean>;

  /**
   * role を省くと、クエリに role を付けない。clientId を渡すと、クエリの client に付ける。
   * spectator が true なら、クエリに spectator=1 を付ける（野次専門）
   */
  constructor(
    roomCode: string,
    role?: string,
    clientId?: string,
    spectator = false,
    ip: string = crypto.randomUUID(),
  ) {
    const url = new URL(`/api/rooms/${roomCode}/ws`, serverUrl);
    if (role !== undefined) url.searchParams.set("role", role);
    if (clientId !== undefined) url.searchParams.set("client", clientId);
    if (spectator) url.searchParams.set("spectator", "1");
    url.protocol = "ws:";
    this.ws = new NodeWebSocket(url, { headers: { "cf-connecting-ip": ip } });
    openClients.add(this);
    this.ws.addEventListener("message", (event) => {
      const message: unknown = JSON.parse(event.data as string);
      if (this.waiting) {
        this.waiting(message);
        this.waiting = undefined;
      } else {
        this.received.push(message);
      }
    });
    this.closed = new Promise((resolve) => {
      this.ws.addEventListener("close", (event) => resolve(event.code));
    });
    // 開発サーバーでつながらなかったときは、error だけが届き、close は届かない
    this.opened = new Promise((resolve) => {
      this.ws.addEventListener("open", () => resolve(true));
      this.ws.addEventListener("error", () => resolve(false));
      this.ws.addEventListener("close", () => resolve(false));
    });
  }

  /** 次のメッセージ。届いていなければ待つ */
  next(): Promise<unknown> {
    if (this.received.length > 0) return Promise.resolve(this.received.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // あとから届いたメッセージを、待つのをやめたところに渡さない
        this.waiting = undefined;
        reject(new Error("メッセージが届きません"));
      }, TIMEOUT);
      this.waiting = (message) => {
        clearTimeout(timer);
        resolve(message);
      };
    });
  }

  /** まだ取り出していないメッセージの数 */
  get pending(): number {
    return this.received.length;
  }

  async send(data: string): Promise<void> {
    if (this.ws.readyState === WebSocket.CONNECTING) {
      await new Promise((resolve) => this.ws.addEventListener("open", resolve, { once: true }));
    }
    this.ws.send(data);
  }

  /** まだ開いていれば閉じる。閉じるのは待たない */
  dispose(): void {
    if (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }

  async close(): Promise<void> {
    this.ws.close();
    await this.closed;
  }
}

/** これまでに作ったルームのコード */
const createdRoomCodes = new Set<string>();

/** POST /api/rooms を呼ぶ。ip を省くと、IP ごとの回数の上限に当たらないように、呼ぶたびに別の IP にする */
function postRooms(ip: string = crypto.randomUUID()): Promise<Response> {
  return fetch(new URL("/api/rooms", serverUrl), {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
  });
}

function getRoom(roomCode: string, ip: string = crypto.randomUUID()): Promise<Response> {
  return fetch(new URL(`/api/rooms/${roomCode}`, serverUrl), {
    headers: { "cf-connecting-ip": ip },
  });
}

async function createRoom(): Promise<string> {
  const response = await postRooms();
  expect(response.status).toBe(200);
  const { roomCode } = (await response.json()) as CreateRoomResponse;
  createdRoomCodes.add(roomCode);
  return roomCode;
}

/**
 * スクリーンと、関節がすべて埋まるまでのスマホ4台をつなぐ。
 * clientIds を渡すと、i 台目のスマホは clientIds[i] を client に付ける
 */
async function fillRoom(
  roomCode: string,
  clientIds: (string | undefined)[] = [],
): Promise<{ screen: Client; phones: Client[] }> {
  const screen = new Client(roomCode, "screen");
  await screen.next();
  const phones: Client[] = [];
  for (let i = 0; i < 4; i++) {
    const phone = new Client(roomCode, "phone", clientIds[i]);
    await phone.next(); // joined
    await screen.next(); // room
    phones.push(phone);
  }
  return { screen, phones };
}

async function closeAll(clients: Client[]): Promise<void> {
  await Promise.all(clients.map((c) => c.close()));
}

describe("POST /api/rooms", () => {
  test("使える文字だけの4文字のルームコードを返す", async () => {
    const roomCode = await createRoom();
    expect(roomCode).toHaveLength(ROOM_CODE_LENGTH);
    for (const char of roomCode) expect(ROOM_CODE_ALPHABET).toContain(char);
  });

  test("作るたびに別のルームコードを返す", async () => {
    const codes = await Promise.all([createRoom(), createRoom(), createRoom()]);
    expect(new Set(codes).size).toBe(codes.length);
  });

  // ローカルの Rate Limiting は時計の分の区切りで数え直すので、区切りをまたいでも断られるまで呼ぶ
  test("同じ IP から続けて呼ぶと、429（too-many-requests）で断る", async () => {
    const ip = crypto.randomUUID();
    let response: Response | undefined;
    for (let i = 0; i < 21; i++) {
      response = await postRooms(ip);
      if (response.status === 429) break;
    }
    expect(response?.status).toBe(429);
    expect(await response?.json()).toEqual({ reason: "too-many-requests" });
  });
});

describe("GET /audio/*", () => {
  test.each(["/audio/sfx/missing.mp3", "/audio/..%2Fx"])("%s は 404 を返す", async (path) => {
    const response = await fetch(new URL(path, serverUrl));
    expect(response.status).toBe(404);
  });
});

describe("GET /api/rooms/:roomCode", () => {
  test("存在・小文字・不正なコード・終了済みを区別し、参加枠を取らない", async () => {
    const roomCode = await createRoom();
    const response = await getRoom(roomCode.toLowerCase());
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await getRoom("INVALID")).status).toBe(404);
    const screen = new Client(roomCode, "screen");
    expect(await screen.next()).toEqual({ type: "room", roomCode, joints: [] });
    await screen.send(JSON.stringify({ type: "close-room" }));
    expect(await screen.next()).toEqual({ type: "room-closed" });
    expect((await getRoom(roomCode)).status).toBe(404);
    await screen.close();
  });

  test("同じ IP から続けて呼ぶと、429（too-many-requests）で断る", async () => {
    const roomCode = await createRoom();
    const ip = crypto.randomUUID();
    let response: Response | undefined;
    // ローカルでは時計の区切りで数え直すので、上限の2倍より1回多く試す
    for (let i = 0; i < GET_LIMIT * 2 + 1; i++) {
      response = await getRoom(roomCode, ip);
      if (response.status === 429) break;
      expect(response.status).toBe(204);
    }
    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("10");
    expect(await response?.json()).toEqual({ reason: "too-many-requests" });
    expect((await getRoom("INVALID", ip)).status).toBe(404);
  });
});

describe("GET /api/rooms/:roomCode/ws", () => {
  test("Upgrade のヘッダーが無ければ 426 を返す", async () => {
    const roomCode = await createRoom();
    const response = await fetch(new URL(`/api/rooms/${roomCode}/ws?role=phone`, serverUrl));
    expect(response.status).toBe(426);
  });

  // 開発サーバーは 101 以外を返すと、ステータスを返さずに接続を切るので、つながらないことだけを確かめる
  test("role が無ければ、つながらない", async () => {
    const roomCode = await createRoom();
    const client = new Client(roomCode);
    expect(await client.opened).toBe(false);
  });

  test("role が screen・phone のどちらでもなければ、つながらない", async () => {
    const roomCode = await createRoom();
    const client = new Client(roomCode, "admin");
    expect(await client.opened).toBe(false);
  });

  test("同じ IP から続けてつなぐと断り、別の IP からはつながる", async () => {
    const roomCode = ["ZZZZ", "YYYY", "XXXX"].find((code) => !createdRoomCodes.has(code))!;
    const ip = crypto.randomUUID();
    let opened = true;
    // ローカルでは時計の区切りで数え直すので、上限の2倍より1回多く試す
    for (let i = 0; i < WS_LIMIT * 2 + 1; i++) {
      const client = new Client(roomCode, "phone", undefined, false, ip);
      opened = await client.opened;
      if (!opened) {
        expect(i).toBeGreaterThanOrEqual(WS_LIMIT);
        break;
      }
      client.dispose();
    }
    expect(opened).toBe(false);
    const other = new Client(roomCode, "phone");
    expect(await other.opened).toBe(true);
    expect(await other.closed).toBe(4001);
  });

  test("スクリーンがつなぐと、room が届く", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    expect(await screen.next()).toEqual({ type: "room", roomCode, joints: [] });
    await screen.close();
  });

  test("スマホには、つないだ順に rightHip・leftHip・rightKnee・leftKnee を割り当てる", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const expected = ["rightHip", "leftHip", "rightKnee", "leftKnee"];
    const phones: Client[] = [];
    for (const [i, joint] of expected.entries()) {
      const phone = new Client(roomCode, "phone");
      phones.push(phone);
      expect(await phone.next()).toEqual({ type: "joined", joint });
      const room = { type: "room", roomCode, joints: expected.slice(0, i + 1) };
      expect(await phone.next()).toEqual(room);
      expect(await screen.next()).toEqual(room);
    }
    // 前からいるスマホにも、参加者が変わるたびに room が届く
    for (const [i, phone] of phones.entries()) {
      for (let n = i + 2; n <= expected.length; n++) {
        expect(await phone.next()).toEqual({
          type: "room",
          roomCode,
          joints: expected.slice(0, n),
        });
      }
    }
    await closeAll([screen, ...phones]);
  });

  test("ルームコードは小文字でも受け付ける", async () => {
    const roomCode = await createRoom();
    const phone = new Client(roomCode.toLowerCase(), "phone");
    expect(await phone.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await phone.next()).toEqual({ type: "room", roomCode, joints: ["rightHip"] });
    await phone.close();
  });

  test("5台目のスマホは、閉じずに参加列に並べ、queued（full）を送る", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const fifth = new Client(roomCode, "phone");
    expect(await fifth.next()).toEqual({ type: "queued", reason: "full" });
    // 並んだスマホは席に入っていないので、room は変わらない
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    expect(fifth.pending).toBe(0);
    await closeAll([screen, ...phones, fifth]);
  });

  test("無いルームには、no-room で断り、4001 で閉じる", async () => {
    // 作っていないルームと、ルームコードの形でないもの
    const notCreated = ["ZZZZ", "YYYY", "XXXX"].find((code) => !createdRoomCodes.has(code))!;
    expect(isRoomCode(notCreated)).toBe(true);
    for (const roomCode of [notCreated, "ABC"]) {
      for (const role of ["screen", "phone"]) {
        const client = new Client(roomCode, role);
        expect(await client.next()).toEqual({ type: "rejected", reason: "no-room" });
        expect(await client.closed).toBe(4001);
      }
    }
  });

  test("スマホの tilt を、担当の関節を付けてスクリーンに送る。別の関節が書かれていても上書きする", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    // phones[2] の担当は rightKnee
    await phones[2]!.send(JSON.stringify({ type: "tilt", seq: 1, angle: 10, joint: "leftHip" }));
    expect(await screen.next()).toEqual({ type: "tilt", seq: 1, angle: 10, joint: "rightKnee" });
    await closeAll([screen, ...phones]);
  });

  test("形の正しくないメッセージは捨てる", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const phone = phones[0]!;
    for (const data of [
      "not json",
      JSON.stringify({ type: "tilt", seq: 1, angle: "x" }),
      '{"type":"tilt","seq":2,"angle":1e309}',
      JSON.stringify({ type: "unknown" }),
    ]) {
      await phone.send(data);
    }
    // 1つの接続のメッセージは順に処理されるので、最後に送った正しい tilt だけが届けばよい
    await phone.send(JSON.stringify({ type: "tilt", seq: 3, angle: -5 }));
    expect(await screen.next()).toEqual({ type: "tilt", seq: 3, angle: -5, joint: "rightHip" });
    expect(screen.pending).toBe(0);
    await closeAll([screen, ...phones]);
  });

  test.each(["start", "retry", "ready"])(
    "スマホの %s は担当の関節を付けてスクリーンに送る",
    async (type) => {
      const roomCode = await createRoom();
      const { screen, phones } = await fillRoom(roomCode);
      await phones[0]!.send(JSON.stringify({ type }));
      expect(await screen.next()).toEqual({ type, joint: "rightHip" });
      await phones[2]!.send(JSON.stringify({ type, joint: "leftHip" }));
      expect(await screen.next()).toEqual({ type, joint: "rightKnee" });
      await closeAll([screen, ...phones]);
    },
  );

  test("スマホのチーム名は正規化して担当の関節を付け、11文字なら捨てる", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    await phones[2]!.send(JSON.stringify({ type: "set-team-name", name: "あ".repeat(11) }));
    await phones[2]!.send(
      JSON.stringify({ type: "set-team-name", name: "ＡＢＣ", joint: "leftHip" }),
    );
    expect(await screen.next()).toEqual({ type: "set-team-name", name: "ABC", joint: "rightKnee" });

    const phase = { type: "phase", phase: "lobby", input: "tilt" };
    await phones[3]!.next(); // room
    await screen.send(JSON.stringify(phase));
    expect(await phones[3]!.next()).toEqual(phase);
    await phones[3]!.send(JSON.stringify({ type: "set-team-name", name: "次の名前" }));
    expect(await screen.next()).toEqual({
      type: "set-team-name",
      name: "次の名前",
      joint: "leftKnee",
    });
    await closeAll([screen, ...phones]);
  });

  test.each([
    { type: "phase", phase: "playing", mode: "normal", input: "tilt" },
    { type: "phase", phase: "result", result: { outcome: "fell", distanceM: 1 } },
  ])("$phase の間はスマホのチーム名を捨てる", async (phase) => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const phone = phones[3]!;
    await phone.next(); // room
    await screen.send(JSON.stringify(phase));
    expect(await phone.next()).toEqual(phase);
    await phone.send(JSON.stringify({ type: "set-team-name", name: "変更" }));
    await phone.send(JSON.stringify({ type: "ready" }));
    expect(await screen.next()).toEqual({ type: "ready", joint: "leftKnee" });
    await closeAll([screen, ...phones]);
  });

  test("チーム名を全員に送り、あとから参加したスマホにも room の前に最後の名前を送る", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next(); // room
    const phones = [];
    for (let i = 0; i < 3; i++) {
      const phone = new Client(roomCode, "phone");
      await phone.next(); // joined
      await screen.next(); // room
      phones.push(phone);
    }
    for (const [i, phone] of phones.entries()) {
      for (let received = i; received < phones.length; received++) {
        expect(await phone.next()).toMatchObject({ type: "room" });
      }
    }

    for (const name of ["最初の名前", "最後の名前"]) {
      const teamName = { type: "team-name", name };
      await screen.send(JSON.stringify(teamName));
      for (const phone of phones) expect(await phone.next()).toEqual(teamName);
    }
    const phase = { type: "phase", phase: "lobby", input: "tilt" };
    const howto = { type: "howto", ready: [] };
    await screen.send(JSON.stringify(phase));
    await screen.send(JSON.stringify(howto));
    expect(await phones[0]!.next()).toEqual(phase);
    expect(await phones[0]!.next()).toEqual(howto);

    const later = new Client(roomCode, "phone");
    expect(await later.next()).toEqual({ type: "joined", joint: "leftKnee" });
    expect(await later.next()).toEqual(phase);
    expect(await later.next()).toEqual(howto);
    expect(await later.next()).toEqual({ type: "team-name", name: "最後の名前" });
    expect(await later.next()).toMatchObject({ type: "room" });
    await closeAll([screen, ...phones, later]);
  });

  test("スクリーンが送った start、retry、ready と、スマホが送った howto は捨てる", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const phone = phones[3]!;
    await phone.next(); // room
    await screen.send(JSON.stringify({ type: "start", joint: "leftKnee" }));
    await screen.send(JSON.stringify({ type: "retry", joint: "leftKnee" }));
    await screen.send(JSON.stringify({ type: "ready", joint: "leftKnee" }));
    const status = { type: "status", active: [] };
    await screen.send(JSON.stringify(status));
    expect(await phone.next()).toEqual(status);
    await phone.send(JSON.stringify({ type: "howto", ready: [] }));
    // status を受け取ったあとに送った tilt だけがスクリーンに届く
    const tilt = { type: "tilt", seq: 1, angle: 0 };
    await phone.send(JSON.stringify(tilt));
    expect(await screen.next()).toEqual({ ...tilt, joint: "leftKnee" });
    await screen.send(JSON.stringify(status));
    expect(await phone.next()).toEqual(status);
    await closeAll([screen, ...phones]);
  });

  test("スクリーンの howto は開いているスマホ全員に届く", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const howto = { type: "howto", ready: [] };
    await screen.send(JSON.stringify(howto));
    for (const [i, phone] of phones.entries()) {
      for (let received = i; received < phones.length; received++) {
        expect(await phone.next()).toMatchObject({ type: "room" });
      }
      expect(await phone.next()).toEqual(howto);
    }
    await closeAll([screen, ...phones]);
  });

  test.each([false, true])(
    "遊び方の間に接続すると順に状態が届く (保存済み phase: %s)",
    async (withPhase) => {
      const roomCode = await createRoom();
      const screen = new Client(roomCode, "screen");
      await screen.next();
      const first = new Client(roomCode, "phone");
      await first.next(); // joined
      await first.next(); // room
      await screen.next(); // room
      const phase = { type: "phase", phase: "lobby", input: "tilt" };
      const howto = { type: "howto", ready: [] };
      if (withPhase) {
        await screen.send(JSON.stringify(phase));
        expect(await first.next()).toEqual(phase);
      }
      await screen.send(JSON.stringify(howto));
      expect(await first.next()).toEqual(howto);

      const phone = new Client(roomCode, "phone");
      expect(await phone.next()).toEqual({ type: "joined", joint: "leftHip" });
      if (withPhase) expect(await phone.next()).toEqual(phase);
      expect(await phone.next()).toEqual(howto);
      const room = { type: "room", roomCode, joints: ["rightHip", "leftHip"] };
      expect(await phone.next()).toEqual(room);
      expect(await screen.next()).toEqual(room);
      await closeAll([screen, first, phone]);
    },
  );

  test("同じ client には最後の howto が届き、phase の後は howto が届かない", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next(); // 接続時の room
    const phone = new Client(roomCode, "phone", "a");
    const joined = { type: "joined", joint: "rightHip" };
    const room = { type: "room", roomCode, joints: ["rightHip"] };
    expect(await phone.next()).toEqual(joined);
    expect(await phone.next()).toEqual(room);
    for (const ready of [[], ["rightHip"]]) {
      const howto = { type: "howto", ready };
      await screen.send(JSON.stringify(howto));
      expect(await phone.next()).toEqual(howto);
    }
    await phone.close();

    const again = new Client(roomCode, "phone", "a");
    expect(await again.next()).toEqual(joined);
    expect(await again.next()).toEqual({ type: "howto", ready: ["rightHip"] });
    expect(await again.next()).toEqual(room);

    const phase = { type: "phase", phase: "lobby", input: "tilt" };
    await screen.send(JSON.stringify(phase));
    expect(await again.next()).toEqual(phase);
    const afterHowto = new Client(roomCode, "phone");
    expect(await afterHowto.next()).toEqual({ type: "joined", joint: "leftHip" });
    expect(await afterHowto.next()).toEqual(phase);
    expect(await afterHowto.next()).toEqual({ ...room, joints: ["rightHip", "leftHip"] });
    await closeAll([screen, again, afterHowto]);
  });

  test("遊び方の間に新しいスマホが空いた関節に入ると、前の人の準備OK を外し、スクリーンにも知らせる", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next(); // room
    const first = new Client(roomCode, "phone"); // client が無いので、切れるとすぐ関節が空く
    await first.next(); // joined
    await first.next(); // room
    await screen.next(); // room
    await screen.send(JSON.stringify({ type: "howto", ready: ["rightHip"] }));
    expect(await first.next()).toEqual({ type: "howto", ready: ["rightHip"] });
    await first.close();
    expect(await screen.next()).toEqual({ type: "room", roomCode, joints: [] });

    const next = new Client(roomCode, "phone");
    expect(await next.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await next.next()).toEqual({ type: "howto", ready: [] });
    expect(await screen.next()).toEqual({ type: "howto", ready: [] });
    expect(await screen.next()).toEqual({ type: "room", roomCode, joints: ["rightHip"] });
    // 保持している howto も外したものになる
    const later = new Client(roomCode, "phone");
    expect(await later.next()).toEqual({ type: "joined", joint: "leftHip" });
    expect(await later.next()).toEqual({ type: "howto", ready: [] });
    await closeAll([screen, next, later]);
  });

  test("スマホが切れると関節を空け、room を送り直す。次のスマホは空いた関節に入る", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    await phones[1]!.close(); // leftHip
    const room = { type: "room", roomCode, joints: ["rightHip", "rightKnee", "leftKnee"] };
    expect(await screen.next()).toEqual(room);

    const again = new Client(roomCode, "phone");
    expect(await again.next()).toEqual({ type: "joined", joint: "leftHip" });
    expect(await screen.next()).toEqual({
      type: "room",
      roomCode,
      joints: ["rightHip", "leftHip", "rightKnee", "leftKnee"],
    });
    await closeAll([screen, phones[0]!, phones[2]!, phones[3]!, again]);
  });

  test("スクリーンがつなぎ直すと、新しい接続に room を送り、tilt は新しい接続にだけ送る", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const screen2 = new Client(roomCode, "screen");
    expect(await screen2.next()).toEqual({
      type: "room",
      roomCode,
      joints: ["rightHip", "leftHip", "rightKnee", "leftKnee"],
    });
    await phones[3]!.send(JSON.stringify({ type: "tilt", seq: 1, angle: 0 }));
    expect(await screen2.next()).toEqual({ type: "tilt", seq: 1, angle: 0, joint: "leftKnee" });
    // 古い接続に遅れて届かないことを確かめるため、少し待つ
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    // 古い接続は、開発サーバーでは閉じたことが届かないので、閉じ終わるのを待たない
    void screen.close();
    await closeAll([screen2, ...phones]);
  });

  // 開発サーバー（@cloudflare/vite-plugin）では、Durable Object が Hibernation の接続を閉じても、
  // クライアントに close が届かない。本番で確かめるまで飛ばす
  test.skip("スクリーンがつなぎ直すと、古い接続を 4000 で閉じる", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const screen2 = new Client(roomCode, "screen");
    await screen2.next();
    expect(await screen.closed).toBe(4000);
    await screen2.close();
  });

  test.each([
    { phase: "lobby", nextId: "new-phone" },
    { phase: "result", nextId: "a" },
  ])("$phase で抜けた席には $nextId がすぐ入れる", async ({ phase, nextId }) => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const leaving = phones[0]!;
    const remaining = phones[1]!;
    for (const [phone, count] of [
      [leaving, 4],
      [remaining, 3],
    ] as const) {
      for (let i = 0; i < count; i++) expect(await phone.next()).toMatchObject({ type: "room" });
    }
    if (phase === "result") {
      const result = {
        type: "phase",
        phase,
        result: { outcome: "goal", distanceM: 10, timeMs: 1000 },
      };
      await screen.send(JSON.stringify(result));
      expect(await leaving.next()).toEqual(result);
      expect(await remaining.next()).toEqual(result);
    }

    await leaving.send(JSON.stringify({ type: "leave" }));
    const vacated = {
      type: "room",
      roomCode,
      joints: ["leftHip", "rightKnee", "leftKnee"],
      vacated: "rightHip",
    };
    expect(await screen.next()).toEqual(vacated);
    expect(await remaining.next()).toEqual(vacated);
    expect(await leaving.next()).toEqual({ type: "left" });

    const next = new Client(roomCode, "phone", nextId);
    expect(await next.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await screen.next()).toEqual({
      type: "room",
      roomCode,
      joints: ["rightHip", "leftHip", "rightKnee", "leftKnee"],
    });
    expect(await leaving.closed).toBe(4004);
  });

  test("leave を送ってすぐ閉じても、予約せずに席を空ける", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    phones[0]!.dispose();
    expect(await screen.next()).toEqual({
      type: "room",
      roomCode,
      joints: ["leftHip", "rightKnee", "leftKnee"],
      vacated: "rightHip",
    });
    const next = new Client(roomCode, "phone", "next");
    expect(await next.next()).toEqual({ type: "joined", joint: "rightHip" });
  });

  describe("スマホの ID（client）と関節の予約", () => {
    const allJoints = ["rightHip", "leftHip", "rightKnee", "leftKnee"];

    test("予約している関節は、ほかのスマホに渡さない", async () => {
      const roomCode = await createRoom();
      const screen = new Client(roomCode, "screen");
      await screen.next();
      const a = new Client(roomCode, "phone", "a");
      expect(await a.next()).toEqual({ type: "joined", joint: "rightHip" });
      await screen.next();
      await a.close();
      expect(await screen.next()).toEqual({ type: "room", roomCode, joints: [] });

      // ID の無いスマホも、別の ID のスマホも、予約されている rightHip には入らない
      const noId = new Client(roomCode, "phone");
      expect(await noId.next()).toEqual({ type: "joined", joint: "leftHip" });
      const other = new Client(roomCode, "phone", "other");
      expect(await other.next()).toEqual({ type: "joined", joint: "rightKnee" });
      const fourth = new Client(roomCode, "phone");
      expect(await fourth.next()).toEqual({ type: "joined", joint: "leftKnee" });
      // 関節が予約で埋まっていれば、満員として列に並べる
      const fifth = new Client(roomCode, "phone");
      expect(await fifth.next()).toEqual({ type: "queued", reason: "full" });
      // 予約した本人は、列に並んでいるスマホより先に戻れる
      const again = new Client(roomCode, "phone", "a");
      expect(await again.next()).toEqual({ type: "joined", joint: "rightHip" });
      await closeAll([screen, noId, other, fourth, fifth, again]);
    });

    test("同じ ID の接続がまだ開いているうちにつなぎ直すと、新しい接続に置き換え、関節は room から抜けない", async () => {
      const roomCode = await createRoom();
      const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
      const again = new Client(roomCode, "phone", "c");
      expect(await again.next()).toEqual({ type: "joined", joint: "rightKnee" });
      expect(await again.next()).toEqual({ type: "room", roomCode, joints: allJoints });
      expect(await screen.next()).toEqual({ type: "room", roomCode, joints: allJoints });
      // 新しい接続の tilt は rightKnee として届く
      await again.send(JSON.stringify({ type: "tilt", seq: 1, angle: 0 }));
      expect(await screen.next()).toEqual({ type: "tilt", seq: 1, angle: 0, joint: "rightKnee" });
      // 古い接続が閉じても、関節の抜けた room は届かない
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(screen.pending).toBe(0);
      // 古い接続は、開発サーバーでは閉じたことが届かないので、閉じ終わるのを待たない
      void phones[2]!.close();
      await closeAll([screen, phones[0]!, phones[1]!, phones[3]!, again]);
    });

    test("プレイ中でも、予約か開いた接続のある ID のスマホには関節を返す。ほかのスマホは queued（playing）で並べる", async () => {
      const roomCode = await createRoom();
      const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
      const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };
      await screen.send(JSON.stringify(playing));
      for (const phone of phones) {
        // fillRoom のあとに届いた room を読み飛ばす
        let message = await phone.next();
        while ((message as { type: string }).type === "room") message = await phone.next();
        expect(message).toEqual(playing);
      }

      // 予約のある ID
      await phones[0]!.close();
      await screen.next();
      const returned = new Client(roomCode, "phone", "a");
      expect(await returned.next()).toEqual({ type: "joined", joint: "rightHip" });
      expect(await returned.next()).toEqual(playing);

      // 接続がまだ開いている ID
      const replaced = new Client(roomCode, "phone", "b");
      expect(await replaced.next()).toEqual({ type: "joined", joint: "leftHip" });
      expect(await replaced.next()).toEqual(playing);

      // ID の無いスマホと、知らない ID のスマホ
      const strangers = [undefined, "stranger"].map((id) => new Client(roomCode, "phone", id));
      for (const stranger of strangers) {
        expect(await stranger.next()).toEqual({ type: "queued", reason: "playing" });
      }
      void phones[1]!.close();
      await closeAll([screen, phones[2]!, phones[3]!, returned, replaced, ...strangers]);
    });

    test("スマホが戻ったときはカウントダウンの残り時間を送り、開始後は playing だけを送る", async () => {
      const roomCode = await createRoom();
      const screen = new Client(roomCode, "screen");
      await screen.next(); // room
      const phone = new Client(roomCode, "phone", "a");
      await phone.next(); // joined
      await phone.next(); // room
      await screen.next(); // room

      const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };
      const countdown = {
        kind: "readyGo",
        durationMs: 1_500,
        remainingMs: 1_500,
        delayMs: { rightHip: 42 },
      };
      const phase = { ...playing, countdown };
      await screen.send(JSON.stringify(phase));
      expect(await phone.next()).toEqual(phase);

      await new Promise((resolve) => setTimeout(resolve, 30));
      const returned = new Client(roomCode, "phone", "a");
      expect(await returned.next()).toEqual({ type: "joined", joint: "rightHip" });
      const replay = v.parse(PhaseMessage, await returned.next());
      expect(replay).toEqual({
        ...phase,
        countdown: { ...countdown, remainingMs: expect.any(Number) },
      });
      if (replay.phase !== "playing" || replay.countdown === undefined) {
        throw new Error("カウントダウンの残り時間が届きません");
      }
      const { remainingMs } = replay.countdown;
      expect(remainingMs).toBeGreaterThan(0);
      expect(remainingMs).toBeLessThan(countdown.remainingMs);

      await new Promise((resolve) => setTimeout(resolve, remainingMs + 5));
      const afterGo = new Client(roomCode, "phone", "a");
      expect(await afterGo.next()).toEqual({ type: "joined", joint: "rightHip" });
      expect(await afterGo.next()).toEqual(playing);

      const returnedScreen = new Client(roomCode, "screen");
      await returnedScreen.next(); // room
      expect(await returnedScreen.next()).toEqual(phase);
      await closeAll([screen, phone, returned, afterGo, returnedScreen]);
    });
  });
});

describe("参加列", () => {
  const allJoints = ["rightHip", "leftHip", "rightKnee", "leftKnee"];
  const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };
  const result = { type: "phase", phase: "result", result: { outcome: "fell", distanceM: 3 } };

  /** 受け取ったメッセージを、type が合うものが届くまで読み飛ばす */
  async function nextOfType(client: Client, type: string): Promise<unknown> {
    for (;;) {
      const message = await client.next();
      if ((message as { type: string }).type === type) return message;
    }
  }

  test("席が空くと、並んだ順に同じ接続へ joined を送る", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });

    await phones[1]!.send(JSON.stringify({ type: "leave" }));
    expect(await first.next()).toEqual({ type: "joined", joint: "leftHip" });
    expect(await first.next()).toEqual({ type: "room", roomCode, joints: allJoints });
    // 2番目のスマホは並んだまま
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(second.pending).toBe(0);
    // 席に入った接続の tilt は、その関節として届く
    await first.send(JSON.stringify({ type: "tilt", seq: 1, angle: 0 }));
    expect(await nextOfType(screen, "tilt")).toEqual({
      type: "tilt",
      seq: 1,
      angle: 0,
      joint: "leftHip",
    });

    await phones[3]!.send(JSON.stringify({ type: "leave" }));
    expect(await second.next()).toEqual({ type: "joined", joint: "leftKnee" });
    await closeAll([screen, phones[0]!, phones[2]!, first, second]);
  });

  test("プレイ中は席が空いても渡さず、結果になったら渡す。残ったスマホには理由を送り直す", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    await screen.send(JSON.stringify(playing));
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "playing" });
    // 野次をプレイ中だけ送れるように、列のスマホにも phase を送る
    expect(await first.next()).toEqual(playing);
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "playing" });
    expect(await second.next()).toEqual(playing);

    // ID の無いスマホは予約しないので、関節がすぐ空く。それでもプレイ中は渡さない
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(first.pending).toBe(0);

    await screen.send(JSON.stringify(result));
    expect(await first.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await first.next()).toEqual(result);
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });
    expect(await second.next()).toEqual(result);
    await closeAll([screen, phones[1]!, phones[2]!, phones[3]!, first, second]);
  });

  test("切れたスマホは、同じ ID で戻れば列の元の位置に戻る。戻るまでのあいだに空いた席は、次のスマホに渡す", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });
    const third = new Client(roomCode, "phone", "q3");
    expect(await third.next()).toEqual({ type: "queued", reason: "full" });

    // 先頭が切れているあいだに席が空くと、2番目に渡す
    await first.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    expect(await second.next()).toEqual({ type: "joined", joint: "rightHip" });

    // 戻った先頭は、3番目より前に並ぶ
    const back = new Client(roomCode, "phone", "q1");
    expect(await back.next()).toEqual({ type: "queued", reason: "full" });
    await phones[1]!.send(JSON.stringify({ type: "leave" }));
    expect(await back.next()).toEqual({ type: "joined", joint: "leftHip" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(third.pending).toBe(0);
    await closeAll([screen, phones[2]!, phones[3]!, second, back, third]);
  });

  test("同じ ID で別のタブから並ぶと、前の接続を置き換えて列の位置を引き継ぐ", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });

    const otherTab = new Client(roomCode, "phone", "q1");
    expect(await otherTab.next()).toEqual({ type: "queued", reason: "full" });
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    // 前の接続ではなく新しいタブに、2番目のスマホより先に渡す
    expect(await otherTab.next()).toEqual({ type: "joined", joint: "rightHip" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(first.pending).toBe(0);
    expect(second.pending).toBe(0);
    // 前の接続は、開発サーバーでは閉じたことが届かないので、閉じ終わるのを待たない
    first.dispose();
    await closeAll([screen, phones[1]!, phones[2]!, phones[3]!, otherTab, second]);
  });

  test("並んだスマホの leave は、列から外して left を送り、位置を予約しない", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });

    await first.send(JSON.stringify({ type: "leave" }));
    expect(await first.next()).toEqual({ type: "left" });
    expect(await first.closed).toBe(4004);
    // 抜けたスマホが戻っても、後ろにつく
    const back = new Client(roomCode, "phone", "q1");
    expect(await back.next()).toEqual({ type: "queued", reason: "full" });
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    expect(await second.next()).toEqual({ type: "joined", joint: "rightHip" });
    await closeAll([screen, phones[1]!, phones[2]!, phones[3]!, second, back]);
  });

  test("並んでいるあいだは team-name を送らず、席に入ったときに保持しているものを送る", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const fifth = new Client(roomCode, "phone");
    expect(await fifth.next()).toEqual({ type: "queued", reason: "full" });
    const teamName = { type: "team-name", name: "ふにゃ組" };
    await screen.send(JSON.stringify(teamName));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(fifth.pending).toBe(0);
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    expect(await fifth.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await fifth.next()).toEqual(teamName);
    expect(await fifth.next()).toEqual({ type: "room", roomCode, joints: allJoints });
    await closeAll([screen, phones[1]!, phones[2]!, phones[3]!, fifth]);
  });

  test("並んだスマホが送った tilt・start・ready は捨てる", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const fifth = new Client(roomCode, "phone");
    expect(await fifth.next()).toEqual({ type: "queued", reason: "full" });
    for (const type of ["start", "retry", "ready"]) await fifth.send(JSON.stringify({ type }));
    await fifth.send(JSON.stringify({ type: "tilt", seq: 1, angle: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    await closeAll([screen, ...phones, fifth]);
  });
});

describe("野次専門", () => {
  const allJoints = ["rightHip", "leftHip", "rightKnee", "leftKnee"];

  class SpectatorClient extends Client {
    constructor(roomCode: string, clientId?: string) {
      super(roomCode, "phone", clientId, true);
    }
  }
  test("spectator=1 でつなぐと spectating が届き、席が空いていても関節を受け取らない", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const watcher = new SpectatorClient(roomCode, "w");
    expect(await watcher.next()).toEqual({ type: "spectating" });
    const phone = new Client(roomCode, "phone", "p");
    expect(await phone.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await screen.next()).toEqual({ type: "room", roomCode, joints: ["rightHip"] });
    // 野次専門には room を送らない。phase は、野次をプレイ中だけ送れるように送る
    const lobby = { type: "phase", phase: "lobby", input: "tilt" };
    await screen.send(JSON.stringify(lobby));
    expect(await watcher.next()).toEqual(lobby);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(watcher.pending).toBe(0);
    await closeAll([screen, watcher, phone]);
  });

  test("参加列の spectate で野次専門になり、席が空いても渡さない。join-queue で列の後ろにつく", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const first = new Client(roomCode, "phone", "q1");
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    const second = new Client(roomCode, "phone", "q2");
    expect(await second.next()).toEqual({ type: "queued", reason: "full" });

    await first.send(JSON.stringify({ type: "spectate" }));
    expect(await first.next()).toEqual({ type: "spectating" });
    await phones[0]!.send(JSON.stringify({ type: "leave" }));
    expect(await second.next()).toEqual({ type: "joined", joint: "rightHip" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(first.pending).toBe(0);

    // 野次専門から列に戻ると、列の後ろ（ここでは先頭）につき、空けば席に入る
    await first.send(JSON.stringify({ type: "join-queue" }));
    expect(await first.next()).toEqual({ type: "queued", reason: "full" });
    await phones[1]!.send(JSON.stringify({ type: "leave" }));
    expect(await first.next()).toEqual({ type: "joined", joint: "leftHip" });
    expect(await first.next()).toEqual({ type: "room", roomCode, joints: allJoints });
    await closeAll([screen, phones[2]!, phones[3]!, first, second]);
  });

  test("席が空いているときに join-queue を送ると、すぐ席に入る", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const watcher = new SpectatorClient(roomCode, "w");
    expect(await watcher.next()).toEqual({ type: "spectating" });
    await watcher.send(JSON.stringify({ type: "join-queue" }));
    expect(await watcher.next()).toEqual({ type: "joined", joint: "rightHip" });
    await closeAll([screen, watcher]);
  });

  test("同じ ID で野次専門としてつなぐと、席を持つ接続を置き換えて、席を予約せずに空ける", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode, ["a", "b", "c", "d"]);
    const queued = new Client(roomCode, "phone", "q1");
    expect(await queued.next()).toEqual({ type: "queued", reason: "full" });
    const watcher = new SpectatorClient(roomCode, "b");
    expect(await watcher.next()).toEqual({ type: "spectating" });
    // 空いた leftHip は、列のスマホに渡す
    expect(await queued.next()).toEqual({ type: "joined", joint: "leftHip" });
    phones[1]!.dispose();
    await closeAll([screen, phones[0]!, phones[2]!, phones[3]!, queued, watcher]);
  });

  test("野次専門の leave は left を送って閉じ、ほかのメッセージは捨てる", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const watcher = new SpectatorClient(roomCode);
    expect(await watcher.next()).toEqual({ type: "spectating" });
    for (const type of ["start", "retry", "ready", "spectate"]) {
      await watcher.send(JSON.stringify({ type }));
    }
    await watcher.send(JSON.stringify({ type: "tilt", seq: 1, angle: 0 }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    expect(watcher.pending).toBe(0);
    await watcher.send(JSON.stringify({ type: "leave" }));
    expect(await watcher.next()).toEqual({ type: "left" });
    expect(await watcher.closed).toBe(4004);
    await closeAll([screen]);
  });
});

describe("野次のスタンプ", () => {
  const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };

  class SpectatorClient extends Client {
    constructor(roomCode: string, clientId?: string) {
      super(roomCode, "phone", clientId, true);
    }
  }

  /** screen が次に受け取る heckle まで読み飛ばす。届かなければ undefined */
  async function nextHeckle(screen: Client): Promise<unknown> {
    try {
      for (;;) {
        const message = await screen.next();
        if ((message as { type: string }).type === "heckle") return message;
      }
    } catch {
      return undefined;
    }
  }

  test("列と野次専門にも phase を送り、プレイ中だけスタンプをスクリーンに中継する", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const queued = new Client(roomCode, "phone", "q1");
    expect(await queued.next()).toEqual({ type: "queued", reason: "full" });
    const watcher = new SpectatorClient(roomCode, "w");
    expect(await watcher.next()).toEqual({ type: "spectating" });

    // プレイ中でなければ捨てる
    await watcher.send(JSON.stringify({ type: "heckle", stamp: "cheer" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);

    await screen.send(JSON.stringify(playing));
    expect(await queued.next()).toEqual({ type: "queued", reason: "playing" });
    expect(await queued.next()).toEqual(playing);
    expect(await watcher.next()).toEqual(playing);

    await watcher.send(JSON.stringify({ type: "heckle", stamp: "fall" }));
    expect(await nextHeckle(screen)).toEqual({ type: "heckle", stamp: "fall" });
    await queued.send(JSON.stringify({ type: "heckle", stamp: "go" }));
    expect(await nextHeckle(screen)).toEqual({ type: "heckle", stamp: "go" });

    // 席に入っているスマホのスタンプは捨てる。1秒たたずに届いた2つ目も捨てる
    await phones[0]!.send(JSON.stringify({ type: "heckle", stamp: "cheer" }));
    await watcher.send(JSON.stringify({ type: "heckle", stamp: "danger" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.pending).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 700));
    await watcher.send(JSON.stringify({ type: "heckle", stamp: "danger" }));
    expect(await nextHeckle(screen)).toEqual({ type: "heckle", stamp: "danger" });
    await closeAll([screen, ...phones, queued, watcher]);
  });

  test("カウントダウンのあいだは捨て、あとから来た野次専門には残りを計算し直した phase を送る", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const countdown = { kind: "count", durationMs: 3000, remainingMs: 1500, delayMs: {} };
    await screen.send(JSON.stringify({ ...playing, countdown }));
    const watcher = new SpectatorClient(roomCode);
    expect(await watcher.next()).toEqual({ type: "spectating" });
    const replay = (await watcher.next()) as { countdown: { remainingMs: number } };
    expect(replay.countdown.remainingMs).toBeGreaterThan(0);
    expect(replay.countdown.remainingMs).toBeLessThanOrEqual(1500);
    await watcher.send(JSON.stringify({ type: "heckle", stamp: "cheer" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    await closeAll([screen, watcher]);
  });
});

describe("野次の玉", () => {
  const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };

  /** screen が次に受け取る throw まで読み飛ばす。届かなければ undefined */
  async function nextThrow(screen: Client): Promise<unknown> {
    try {
      for (;;) {
        const message = await screen.next();
        if ((message as { type: string }).type === "throw") return message;
      }
    } catch {
      return undefined;
    }
  }

  test("玉ありのプレイ中だけ、列と野次専門の玉をスクリーンに中継する", async () => {
    const roomCode = await createRoom();
    const { screen, phones } = await fillRoom(roomCode);
    const queued = new Client(roomCode, "phone", "q1");
    expect(await queued.next()).toEqual({ type: "queued", reason: "full" });
    const watcher = new Client(roomCode, "phone", "w", true);
    expect(await watcher.next()).toEqual({ type: "spectating" });

    // 玉なしのプレイ中は捨てる
    await screen.send(JSON.stringify({ ...playing, balls: false }));
    expect(await watcher.next()).toEqual({ ...playing, balls: false });
    await watcher.send(JSON.stringify({ type: "throw" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);

    await screen.send(JSON.stringify({ ...playing, balls: true }));
    expect(await watcher.next()).toEqual({ ...playing, balls: true });
    await watcher.send(JSON.stringify({ type: "throw" }));
    expect(await nextThrow(screen)).toEqual({ type: "throw" });
    await queued.send(JSON.stringify({ type: "throw" }));
    expect(await nextThrow(screen)).toEqual({ type: "throw" });

    // 席に入っているスマホの玉と、間をあけずに届いた2つ目は捨てる
    await phones[0]!.send(JSON.stringify({ type: "throw" }));
    await watcher.send(JSON.stringify({ type: "throw" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.pending).toBe(0);
    await closeAll([screen, ...phones, queued, watcher]);
  });

  test("カウントダウンのあいだは捨て、あとから来た野次専門にも玉ありを送る", async () => {
    const roomCode = await createRoom();
    const screen = new Client(roomCode, "screen");
    await screen.next();
    const countdown = { kind: "count", durationMs: 3000, remainingMs: 1500, delayMs: {} };
    await screen.send(JSON.stringify({ ...playing, balls: true, countdown }));
    const watcher = new Client(roomCode, "phone", undefined, true);
    expect(await watcher.next()).toEqual({ type: "spectating" });
    expect(await watcher.next()).toMatchObject({ balls: true });
    await watcher.send(JSON.stringify({ type: "throw" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.pending).toBe(0);
    await closeAll([screen, watcher]);
  });
});

test("スクリーンがルームを閉じると全員に終了が届き、旧コードではスクリーンもスマホも入れない", async () => {
  const roomCode = await createRoom();
  const { screen, phones } = await fillRoom(roomCode, ["reset-test-a", "reset-test-b"]);
  // スマホから同じ命令を送っても、ルームは閉じられない。
  await phones[0]!.send(JSON.stringify({ type: "close-room" }));
  await phones[0]!.send(JSON.stringify({ type: "tilt", seq: 1, angle: 30 }));
  expect(await screen.next()).toEqual({ type: "tilt", seq: 1, angle: 30, joint: "rightHip" });

  await screen.send(JSON.stringify({ type: "close-room" }));
  expect(await screen.next()).toEqual({ type: "room-closed" });
  for (const phone of phones) {
    let received = await phone.next();
    while ((received as { type: string }).type === "room") received = await phone.next();
    expect(received).toEqual({ type: "room-closed" });
  }
  // 同じ ID で戻ろうとしても、参加者のいない閉じたルームでも、復活しない。
  for (const role of ["screen", "phone"]) {
    const returning = new Client(roomCode, role, "reset-test-a");
    expect(await returning.next()).toEqual({ type: "rejected", reason: "no-room" });
  }
});
