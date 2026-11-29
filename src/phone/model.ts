// スマホのページの状態。React の外に置く、純粋な関数だけ
import type { ConnectionState, PhoneReceived } from "../net/client.ts";
import { MAX_DELAY_MS, type CountdownKind } from "../shared/countdown.ts";
import { RECONNECT_GRACE_MS, isRoomCode, normalizeRoomCode } from "../shared/room.ts";
import {
  ROOM_CLOSED_CODE,
  LEFT_CODE,
  type InputMethod,
  type Joint,
  type PhaseMessage,
  type PlayResult,
} from "../shared/messages.ts";

export interface PhoneCountdown {
  kind: CountdownKind;
  durationMs: number;
  /** スマホの performance.now() で数えた開始時刻 */
  endsAt: number;
}

/** ルームの進行。サーバーが phase を送らないうちは lobby とみなす */
export type RoomPhase =
  | { kind: "lobby"; howto?: { ready: readonly Joint[] } }
  | {
      kind: "playing";
      countdown?: PhoneCountdown;
      /** 野次が玉入れの玉を投げられるか。スクリーンがロビーで決め、playing の phase で知らせる */
      balls?: boolean;
    }
  | { kind: "result"; result: PlayResult };

/** ページが取りうる状態は、この中のどれか1つだけ */
export type PhoneState =
  /** URL に有効なルームコードが無い */
  | { kind: "invalid-room" }
  /** 参加ボタンを出している */
  | { kind: "ready" }
  /** 傾きの読み取りの許可を求めている（iOS） */
  | { kind: "asking-permission" }
  /** 許可のあと、傾きが届くかを確かめている。届かない端末は、ルームにつながずに断る */
  | { kind: "checking-tilt" }
  /** 傾きを読み取れない端末。ルームにはつないでいない */
  | { kind: "unsupported" }
  /**
   * 許可されなかった。iOS は一度断ると Safari を開いているあいだ覚えていて、
   * もう一度求めても許可の画面を出さずにすぐ断るので、ページからはやり直せない。Safari を開き直してもらう
   */
  | { kind: "permission-denied" }
  /** つないでいる。joined か queued か rejected を待つ */
  | { kind: "connecting" }
  /** 参加列に並んでいる。満員（full）かプレイ中（playing）。席が空けば、サーバーが joined を送ってくる。reason は最後に届いた queued の理由 */
  | {
      kind: "waiting";
      reason: "full" | "playing";
      /** ルームの進行。野次をプレイ中だけ送れるようにする。サーバーが phase を送るまでは無い */
      phase?: RoomPhase;
    }
  /** 野次専門。席が空いても入らない。「参加列に入る」で参加列の後ろにつく */
  | {
      kind: "spectating";
      /** 「参加列に入る」を押して、傾きの許可やサーバーの返事（queued か joined）を待っている */
      joiningQueue: boolean;
      /** ルームの進行。野次をプレイ中だけ送れるようにする。サーバーが phase を送るまでは無い */
      phase?: RoomPhase;
    }
  | {
      kind: "joined";
      joint: Joint;
      /** 接続中のスマホの数 */
      count: number;
      phase: RoomPhase;
      teamName: string | undefined;
      /** 操作方法。スクリーンがロビーで選び、phase で知らせる。結果の phase には無いので、前の値を残す */
      input: InputMethod;
      /** 「抜ける」を押して、サーバーの受け付け（left）を待っている。つなぎ直しても残す */
      leaving: boolean;
      /** 遊び方の間に、このスマホで準備OK を押した。スクリーンの返事（howto の ready）を待たずに表示を変える */
      readyPressed: boolean;
      /** 自分の関節の入力がスクリーンに届いている（プレイ中だけ意味がある） */
      active: boolean;
      /**
       * 切れてから、つなぎ直して joined を受け取るまでは reconnecting。
       * トランスポートが開いただけでは、まだ参加できていない（断られることもある）ので open にしない。
       * joined のあと、room を受け取るまでは rejoining。サーバーは joined → phase・howto・team-name（あれば）→ room の順に送るので、
       * room が届けばルームの状態はそろっている。
       * reconnecting と rejoining のあいだも、関節などの表示は残す
       */
      link: "open" | "reconnecting" | "rejoining";
      /** つなぎ直しの残り秒数を数え始めた時刻（ミリ秒）。open のあいだは undefined */
      reconnectingSince: number | undefined;
    }
  /** ルームが無いので、つなぎ直さない */
  | { kind: "rejected"; reason: "no-room" }
  /** 閉じた。もうつなぎ直さない。replaced は別のタブに置き換えられたとき */
  | { kind: "closed"; replaced: boolean }
  | { kind: "ended"; reason: "left" | "room-closed"; joint?: Joint };

export type PhoneEvent =
  | { type: "tap-join" }
  /** 参加前の画面の「野次で見る」。傾きの許可は求めず、すぐ野次専門としてつなぐ */
  | { type: "tap-watch" }
  /** 順番待ちの画面の「参加列を抜ける」。サーバーの返事（spectating）を待たずに野次専門の画面にする */
  | { type: "tap-spectate" }
  /** 野次専門が「参加列に入る」を押したが、傾きを使えなかった。参加列には入らずに、その理由の画面にする */
  | { type: "queue-blocked"; reason: "permission-denied" | "unsupported" }
  /** 野次専門の画面の「参加列に入る」 */
  | { type: "tap-join-queue" }
  | { type: "cancel-wait" }
  | { type: "tap-leave" }
  | { type: "tap-ready" }
  | { type: "permission"; granted: boolean }
  | { type: "tilt-check"; supported: boolean }
  /** at は、接続の状態が変わった時刻（ミリ秒） */
  | { type: "connection"; state: ConnectionState; at: number }
  | { type: "message"; message: PhoneReceived; at: number };

/** サーバーが、同じ ID の新しい接続に置き換えて閉じたときの close コード（docs/api.md） */
const REPLACED = 4000;

/** サーバーが、切れたスマホの関節を取っておく時間（docs/api.md の「スマホの ID と関節の予約」） */
export { RECONNECT_GRACE_MS };

/** つなぎ直しの残り秒数。切り上げて、0 より下にはしない */
export function reconnectRemainingSeconds(since: number, now: number): number {
  return Math.max(0, Math.ceil((since + RECONNECT_GRACE_MS - now) / 1000));
}

/** ?room= のルームコード。無い・形が違うときは undefined */
export function parseRoom(search: string): string | undefined {
  const raw = new URLSearchParams(search).get("room");
  if (raw === null) return undefined;
  const code = normalizeRoomCode(raw.trim());
  return isRoomCode(code) ? code : undefined;
}

export function initialState(room: string | undefined): PhoneState {
  return room === undefined ? { kind: "invalid-room" } : { kind: "ready" };
}

export function isHowtoReady(state: Extract<PhoneState, { kind: "joined" }>): boolean {
  return (
    state.phase.kind === "lobby" &&
    state.phase.howto !== undefined &&
    (state.readyPressed || state.phase.howto.ready.includes(state.joint))
  );
}

export function reduce(state: PhoneState, event: PhoneEvent): PhoneState {
  switch (event.type) {
    case "tap-join":
      return state.kind === "ready" ? { kind: "asking-permission" } : state;
    case "tap-watch":
      return state.kind === "ready" ? { kind: "connecting" } : state;
    case "tap-spectate":
      return state.kind === "waiting"
        ? { kind: "spectating", joiningQueue: false, ...watchedPhase(state) }
        : state;
    case "tap-join-queue":
      return state.kind === "spectating" && !state.joiningQueue
        ? { ...state, joiningQueue: true }
        : state;
    case "queue-blocked":
      return state.kind === "spectating" ? { kind: event.reason } : state;
    case "cancel-wait":
      // 押したのと同時に joined が届いて、先に反映されることがある。押した人はやめたいので、それでも参加前に戻す
      return state.kind === "waiting" || state.kind === "spectating" || state.kind === "joined"
        ? { kind: "ready" }
        : state;
    case "tap-leave":
      // 押した直後に phase が変わっても、送る session とずれないよう phase は見ない
      return state.kind === "joined" && !state.leaving ? { ...state, leaving: true } : state;
    case "tap-ready":
      return state.kind === "joined" && state.phase.kind === "lobby" && state.phase.howto
        ? { ...state, readyPressed: true }
        : state;
    case "permission":
      if (state.kind !== "asking-permission") return state;
      return event.granted ? { kind: "checking-tilt" } : { kind: "permission-denied" };
    case "tilt-check":
      if (state.kind !== "checking-tilt") return state;
      return event.supported ? { kind: "connecting" } : { kind: "unsupported" };
    case "connection":
      return onConnection(state, event.state, event.at);
    case "message":
      return onMessage(state, event.message, event.at);
  }
}

function onConnection(state: PhoneState, connection: ConnectionState, at: number): PhoneState {
  if (state.kind === "ended") return state;
  switch (connection.status) {
    case "connecting":
    case "open":
      // 参加し直せたかは joined で分かる
      return state;
    case "reconnecting":
      // reconnecting のあいだは、最初に切れた時刻を残す。rejoining で切れたら、サーバーが予約し直すので数え直す
      return state.kind === "joined" && state.link !== "reconnecting"
        ? { ...state, link: "reconnecting", reconnectingSince: at }
        : state;
    case "closed":
      if (connection.code === ROOM_CLOSED_CODE || connection.code === LEFT_CODE) {
        return {
          kind: "ended",
          reason: connection.code === LEFT_CODE ? "left" : "room-closed",
          joint: state.kind === "joined" ? state.joint : undefined,
        };
      }
      // つなぎ直しを諦めるころには、サーバーの予約も切れている。抜けたものとして扱う
      if (state.kind === "joined" && state.leaving) {
        return { kind: "ended", reason: "left", joint: state.joint };
      }
      // 断られたあとに閉じるので、断った理由を残す
      if (state.kind === "rejected" || state.kind === "invalid-room") return state;
      if (
        state.kind === "joined" ||
        state.kind === "connecting" ||
        state.kind === "waiting" ||
        state.kind === "spectating"
      ) {
        return { kind: "closed", replaced: connection.code === REPLACED };
      }
      return state;
  }
}

function onMessage(state: PhoneState, message: PhoneReceived, at: number): PhoneState {
  if (state.kind === "ended") return state;
  switch (message.type) {
    case "room-closed":
    case "left":
      return {
        kind: "ended",
        reason: message.type,
        joint: state.kind === "joined" ? state.joint : undefined,
      };
    case "joined":
      if (state.kind === "joined") {
        // つなぎ直したとき。phase はこのあと届くので、届かなければロビーに戻す
        return {
          ...state,
          joint: message.joint,
          phase: { kind: "lobby" },
          readyPressed: state.joint === message.joint && state.readyPressed,
          active: false,
          link: state.link === "open" ? "open" : "rejoining",
        };
      }
      if (
        state.kind === "connecting" ||
        state.kind === "rejected" ||
        state.kind === "waiting" ||
        state.kind === "spectating"
      ) {
        return {
          kind: "joined",
          joint: message.joint,
          count: 1,
          phase: { kind: "lobby" },
          teamName: undefined,
          input: "tilt",
          leaving: false,
          readyPressed: false,
          active: false,
          link: "open",
          reconnectingSince: undefined,
        };
      }
      return state;
    case "rejected":
      if (state.kind === "joined" && state.leaving) {
        return { kind: "ended", reason: "left", joint: state.joint };
      }
      if (
        state.kind !== "connecting" &&
        state.kind !== "joined" &&
        state.kind !== "rejected" &&
        state.kind !== "waiting" &&
        state.kind !== "spectating"
      ) {
        return state;
      }
      return state.kind === "rejected" ? state : { kind: "rejected", reason: message.reason };
    case "queued":
      // 抜けるを押したあと、つなぎ直して列に並べられた。session が leave を送り直すので、抜けたものとして扱う
      if (state.kind === "joined" && state.leaving) {
        return { kind: "ended", reason: "left", joint: state.joint };
      }
      // 参加していたスマホも、つなぎ直したときに列に並べられることがある（60秒を過ぎて、次のプレイが始まっていたなど）
      if (
        state.kind !== "connecting" &&
        state.kind !== "joined" &&
        state.kind !== "waiting" &&
        state.kind !== "spectating"
      ) {
        return state;
      }
      return state.kind === "waiting" && state.reason === message.reason
        ? state
        : { kind: "waiting", reason: message.reason, ...watchedPhase(state) };
    case "spectating":
      // 抜けるを押したあと、つなぎ直して野次専門として受け付けられた（session が leave を送り直す）
      if (state.kind === "joined" && state.leaving) {
        return { kind: "ended", reason: "left", joint: state.joint };
      }
      if (state.kind === "spectating") return state;
      if (state.kind !== "connecting" && state.kind !== "waiting" && state.kind !== "joined") {
        return state;
      }
      return { kind: "spectating", joiningQueue: false, ...watchedPhase(state) };
    case "room":
      if (state.kind !== "joined") return state;
      return state.link === "rejoining"
        ? {
            ...state,
            count: message.joints.length,
            readyPressed:
              state.phase.kind === "lobby" && state.phase.howto !== undefined && state.readyPressed,
            link: "open",
            reconnectingSince: undefined,
          }
        : { ...state, count: message.joints.length };
    case "phase":
      if (state.kind === "waiting" || state.kind === "spectating") {
        return { ...state, phase: toRoomPhase(message, undefined, at) };
      }
      return state.kind === "joined"
        ? {
            ...state,
            phase: toRoomPhase(message, state.joint, at),
            input: message.phase === "result" ? state.input : message.input,
            active: false,
            // つなぎ直したときにサーバーが送り直す lobby では消さない。遊び方の間なら、このあと howto が届く
            readyPressed:
              state.link === "rejoining" && message.phase === "lobby" ? state.readyPressed : false,
          }
        : state;
    case "team-name":
      return state.kind === "joined" ? { ...state, teamName: message.name } : state;
    case "howto":
      // カウントダウンや結果のあとに遅れて届いたものでは、遊び方の画面に戻さない
      return state.kind === "joined" && state.phase.kind === "lobby"
        ? { ...state, phase: { kind: "lobby", howto: { ready: message.ready } } }
        : state;
    case "status": {
      if (state.kind !== "joined") return state;
      const active = message.active.includes(state.joint);
      return active === state.active ? state : { ...state, active };
    }
  }
}

/** 順番待ちと野次専門のあいだで引き継ぐ、ルームの進行 */
function watchedPhase(state: PhoneState): { phase?: RoomPhase } {
  return (state.kind === "waiting" || state.kind === "spectating") && state.phase !== undefined
    ? { phase: state.phase }
    : {};
}

/** 野次を送れるか。プレイ中で、カウントダウンが終わっているとき。now はスマホの performance.now() */
export function canHeckle(phase: RoomPhase | undefined, now: number): boolean {
  return (
    phase?.kind === "playing" && (phase.countdown === undefined || now >= phase.countdown.endsAt)
  );
}

/** 玉入れの玉を投げられるか。玉ありのプレイ中で、カウントダウンが終わっているとき */
export function canThrow(phase: RoomPhase | undefined, now: number): boolean {
  return canHeckle(phase, now) && phase?.kind === "playing" && phase.balls === true;
}

/** joint が無いとき（順番待ちと野次専門）は、遅延を引かない */
function toRoomPhase(message: PhaseMessage, joint: Joint | undefined, at: number): RoomPhase {
  switch (message.phase) {
    case "lobby":
      return { kind: "lobby" };
    case "playing": {
      // 席のスマホは玉を投げないので、玉のあり・なしは順番待ちと野次専門にだけ持たせる
      const balls =
        joint === undefined && message.balls !== undefined ? { balls: message.balls } : {};
      if (message.countdown === undefined) return { kind: "playing", ...balls };
      const { kind, durationMs, remainingMs, delayMs } = message.countdown;
      const delay = Math.min(MAX_DELAY_MS, Math.max(0, (joint && delayMs[joint]) ?? 0));
      const endsAt = at + remainingMs - delay;
      return endsAt > at
        ? { kind: "playing", countdown: { kind, durationMs, endsAt }, ...balls }
        : { kind: "playing", ...balls };
    }
    case "result":
      return { kind: "result", result: message.result };
  }
}
