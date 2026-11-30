import { Hono, type Context } from "hono";
import * as v from "valibot";
import {
  SubmitRankingRequest,
  type CreateRoomRejected,
  type CreateRoomResponse,
  type RankingsResponse,
  type SubmitRankingResponse,
  type TooManyRequests,
} from "../shared/api.ts";
import { audioKey } from "../shared/audio.ts";
import { serveAudio } from "./audio.ts";
import { InputMethod, MODES, Mode, type RejectedMessage } from "../shared/messages.ts";
import {
  isRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from "../shared/room.ts";

export { Ranking } from "./ranking.ts";
export { Room } from "./room.ts";
export { RoomGate } from "./room-gate.ts";

/** Rate Limiting の期間（秒）。cloudflare.config.ts の simple.period とそろえ、Retry-After に使う */
const RATE_LIMIT_PERIODS = {
  ROOM_RATE_LIMIT: 60,
  RANKING_RATE_LIMIT: 60,
  GET_RATE_LIMIT: 10,
  WS_RATE_LIMIT: 10,
} as const;

/**
 * ランキングのシーズン。値を変えると、新しい名前の Durable Object になり、ランキングが空から始まる。
 * 前の値のデータは消えずに残る。発表の前に、この値を変える PR をマージして空にする（手順書の「当日の朝」の「ランキングを空にする」）
 */
const RANKING_SEASON = "2026-11-30";

/** ランキングの Durable Object の名前。シーズンごとに全体で1つ */
const RANKING_OBJECT_NAME = `rankings-${RANKING_SEASON}`;

/** ルームコードが重なったときに作り直す回数 */
const CREATE_ROOM_ATTEMPTS = 10;

/** 門番（RoomGate）の Durable Object の名前。Worker 全体で1つ */
const ROOM_GATE_NAME = "room-gate";

/**
 * 門番が「今日はもう作れない」と答えたとき、次に作れるようになる時刻（ミリ秒）。
 * この isolate のメモリに覚えておき、それまでは門番を呼ばずに断る（断るたびに Durable Object のリクエストを使わない）
 */
let roomGateClosedUntil = 0;

/**
 * ルームの Durable Object を置く地域。指定しないと、ルームを作ったリクエストを受けた拠点の近くにでき、
 * スクリーンの回線が日本の外の拠点（LAX など）につながると、日本のスマホとの往復が遠くなる（設計の「ルームの場所」）
 */
const ROOM_LOCATION_HINT = "apac";

const app = new Hono<{ Bindings: Env }>();

app.get("/audio/*", async (c) => {
  const key = audioKey(new URL(c.req.url).pathname);
  const response = key && (await serveAudio(c.env.AUDIO, key, c.req.raw));
  return response || c.notFound();
});

app.post("/api/rooms", async (c) => {
  const rejected = await rejectRoomCreation(c);
  if (rejected) return rejected;
  for (let i = 0; i < CREATE_ROOM_ATTEMPTS; i++) {
    const roomCode = generateRoomCode();
    if (await getRoom(c, roomCode).create(roomCode)) {
      return c.json<CreateRoomResponse>({ roomCode });
    }
  }
  return c.text("ルームを作れませんでした", 503);
});

app.get("/api/rooms/:roomCode", async (c) => {
  const roomCode = normalizeRoomCode(c.req.param("roomCode"));
  c.header("Cache-Control", "no-store");
  if (!isRoomCode(roomCode)) return c.body(null, 404);
  const rejected = await rejectTooManyRequests(c, "GET_RATE_LIMIT", "room");
  if (rejected) return rejected;
  if (!(await getRoom(c, roomCode).exists())) return c.body(null, 404);
  return c.body(null, 204);
});

app.get("/api/rooms/:roomCode/ws", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.text("WebSocket の接続が必要です", 426);
  }
  const role = c.req.query("role");
  if (role !== "screen" && role !== "phone") {
    return c.text("role には screen か phone を指定してください", 400);
  }
  const roomCode = normalizeRoomCode(c.req.param("roomCode"));
  if (!isRoomCode(roomCode)) {
    // ルームコードの形でなければ、Durable Object を作らずに断る
    console.log({ event: "rejected", reason: "no-room", invalid: true });
    return rejectNoRoom();
  }
  const rejected = await rejectTooManyRequests(c, "WS_RATE_LIMIT");
  if (rejected) return rejected;
  const url = new URL(c.req.url);
  url.searchParams.set("role", role);
  return getRoom(c, roomCode).fetch(new Request(url, c.req.raw));
});

app.get("/api/rankings", async (c) => {
  const mode = v.safeParse(Mode, c.req.query("mode"));
  if (!mode.success) return c.text(`mode には ${MODES.join("・")} のどれかを指定してください`, 400);
  const input = v.safeParse(InputMethod, c.req.query("input"));
  if (!input.success) return c.text("input には tilt か camera を指定してください", 400);
  const rejected = await rejectTooManyRequests(c, "GET_RATE_LIMIT", "rankings");
  if (rejected) return rejected;
  const rankings = await c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME).getTop(
    mode.output,
    input.output,
  );
  return c.json<RankingsResponse>({ mode: mode.output, input: input.output, rankings });
});

// 値の検査と IP ごとの回数で断るものは、Durable Object を呼ばない（設計の「ランキング」）
app.post("/api/rankings", async (c) => {
  const body: unknown = await c.req.json().catch(() => undefined);
  const parsed = v.safeParse(SubmitRankingRequest, body);
  if (!parsed.success) {
    return c.text(`ランキングに保存できない値です：${parsed.issues[0].message}`, 400);
  }
  const rejected = await rejectTooManyRequests(c, "RANKING_RATE_LIMIT");
  if (rejected) return rejected;
  const result = await c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME).submit(
    parsed.output,
  );
  // チーム名はログに書かない
  console.log({
    event: "ranking-saved",
    mode: parsed.output.mode,
    input: parsed.output.input,
    timeMs: parsed.output.timeMs,
    rank: result.entry.rank,
  });
  return c.json<SubmitRankingResponse>(result, 201);
});

/** ルームの Durable Object。場所の指定は、初めて作るときだけ効く */
function getRoom(c: Context<{ Bindings: Env }>, roomCode: string) {
  return c.executionCtx.exports.Room.getByName(roomCode, { locationHint: ROOM_LOCATION_HINT });
}

/** 文字の出やすさが偏らないように、文字の数で割り切れない範囲の乱数は捨てて引き直す */
function generateRoomCode(): string {
  const size = ROOM_CODE_ALPHABET.length;
  const limit = 256 - (256 % size);
  let code = "";
  while (code.length < ROOM_CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH))) {
      if (b < limit && code.length < ROOM_CODE_LENGTH) code += ROOM_CODE_ALPHABET[b % size];
    }
  }
  return code;
}

/**
 * ルームを作るのを断るときは、429 のレスポンスを返す。作ってよければ undefined。
 * 先に IP ごとの連打を調べ（Durable Object を使わない）、通ったものだけ門番で1日の数を調べる
 */
async function rejectRoomCreation(c: Context<{ Bindings: Env }>): Promise<Response | undefined> {
  const tooMany = await rejectTooManyRequests(c, "ROOM_RATE_LIMIT");
  if (tooMany) return tooMany;
  let resetsAt = roomGateClosedUntil;
  // 断られた応答が届くまでに日付が変わっていたら、新しい日の分を聞き直す（1回で足りる）
  for (let attempt = 0; Date.now() >= resetsAt && attempt < 2; attempt++) {
    const result = await c.executionCtx.exports.RoomGate.getByName(ROOM_GATE_NAME).admit();
    if (result.admitted) return undefined;
    resetsAt = result.resetsAt;
  }
  if (resetsAt > Date.now()) roomGateClosedUntil = resetsAt;
  console.log({ event: "rejected", reason: "daily-limit" });
  const retryAfter = Math.max(1, Math.ceil((resetsAt - Date.now()) / 1000));
  return c.json<CreateRoomRejected>({ reason: "daily-limit" }, 429, {
    "Retry-After": String(retryAfter),
  });
}

/**
 * 同じ IP（cf-connecting-ip）から上限を超えて呼ばれたら、429 を返す。超えていなければ undefined。
 * scope があれば別のキーで数え、Retry-After には binding ごとの期間を入れる
 */
async function rejectTooManyRequests(
  c: Context<{ Bindings: Env }>,
  binding: keyof typeof RATE_LIMIT_PERIODS,
  scope?: string,
): Promise<Response | undefined> {
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  const key = scope === undefined ? ip : `${scope}:${ip}`;
  if ((await c.env[binding].limit({ key })).success) return undefined;
  console.log({ event: "rejected", reason: "too-many-requests", path: c.req.path });
  return c.json<TooManyRequests>({ reason: "too-many-requests" }, 429, {
    "Retry-After": String(RATE_LIMIT_PERIODS[binding]),
  });
}

function rejectNoRoom(): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(JSON.stringify({ type: "rejected", reason: "no-room" } satisfies RejectedMessage));
  server.close(4001, "no-room");
  return new Response(null, { status: 101, webSocket: client });
}

export default app;
