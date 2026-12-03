import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as v from "valibot";
import {
  FinishSoloPlayRequest,
  RankingPeriod,
  SOLO_FINISH_MAX_BYTES,
  StartSoloPlayRequest,
  type SoloRankingsResponse,
  type SoloRejectedResponse,
  type SoloSavedResponse,
  type StartSoloPlayResponse,
  type CreateRoomRejected,
  type CreateRoomResponse,
  type RankingsResponse,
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

import { ogTrial } from "./og-trial.ts";
import { RANKING_OBJECT_NAME } from "./ranking.ts";
import { importSoloPlayKey, signSoloPlay, verifySoloPlay } from "./solo-ranking.ts";

export { Ranking } from "./ranking.ts";
export { Room } from "./room.ts";
export { RoomGate } from "./room-gate.ts";

/** Rate Limiting の期間（秒）。cloudflare.config.ts の simple.period とそろえ、Retry-After に使う */
const RATE_LIMIT_PERIODS = {
  ROOM_RATE_LIMIT: 60,
  RANKING_RATE_LIMIT: 60,
  SOLO_PLAY_RATE_LIMIT: 60,
  GET_RATE_LIMIT: 10,
  WS_RATE_LIMIT: 10,
} as const;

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

app.route("/api/og-trial", ogTrial);

app.post("/api/rooms", async (c) => {
  const rejected = await rejectRoomCreation(c);
  if (rejected) return rejected;
  for (let i = 0; i < CREATE_ROOM_ATTEMPTS; i++) {
    const roomCode = generateRoomCode();
    const screenToken = await getRoom(c, roomCode).create(roomCode);
    if (screenToken !== undefined) {
      return c.json<CreateRoomResponse>({ roomCode, screenToken });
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

const RANKING_PERIOD_ERROR = "period には day・week・all のどれかを指定してください";

app.get("/api/rankings", async (c) => {
  const mode = v.safeParse(Mode, c.req.query("mode"));
  if (!mode.success) return c.text(`mode には ${MODES.join("・")} のどれかを指定してください`, 400);
  const input = v.safeParse(InputMethod, c.req.query("input"));
  if (!input.success) return c.text("input には tilt か camera を指定してください", 400);
  const period = v.safeParse(RankingPeriod, c.req.query("period") ?? "all");
  if (!period.success) return c.text(RANKING_PERIOD_ERROR, 400);
  const rejected = await rejectTooManyRequests(c, "GET_RATE_LIMIT", "rankings");
  if (rejected) return rejected;
  const rankings = await c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME).getTop(
    mode.output,
    input.output,
    period.output,
  );
  return c.json<RankingsResponse>({
    mode: mode.output,
    input: input.output,
    period: period.output,
    rankings,
  });
});

app.post("/api/solo/plays", async (c) => {
  const rejected = await rejectTooManyRequests(c, "SOLO_PLAY_RATE_LIMIT");
  if (rejected) return rejected;
  const request = v.safeParse(StartSoloPlayRequest, await c.req.json().catch(() => null));
  if (!request.success) return c.text(request.issues[0].message, 400);
  const playId = await signSoloPlay(await soloPlayKey(c), request.output.mode, Date.now());
  return c.json<StartSoloPlayResponse>({ playId });
});

app.post("/api/solo/plays/:playId", bodyLimit({ maxSize: SOLO_FINISH_MAX_BYTES }), async (c) => {
  const play = await verifySoloPlay(await soloPlayKey(c), c.req.param("playId"));
  if (play === undefined) return c.body(null, 404);
  const request = v.safeParse(FinishSoloPlayRequest, await c.req.json().catch(() => null), {
    abortEarly: true,
  });
  if (!request.success) return c.text(request.issues[0].message, 400);
  // 形の検査で断ったものは回数に入れない（4人で遊ぶときの保存と同じ）
  const rejected = await rejectTooManyRequests(c, "RANKING_RATE_LIMIT", "solo");
  if (rejected) return rejected;
  const result = await c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME).finishSoloPlay(
    { ...request.output, play },
  );
  if (!result.ok) return c.json<SoloRejectedResponse>({ reason: result.reason }, 409);
  return c.json<SoloSavedResponse>({ entry: result.entry, boards: result.boards });
});

app.get("/api/solo/rankings", async (c) => {
  const mode = v.safeParse(Mode, c.req.query("mode"));
  if (!mode.success) return c.text(`mode には ${MODES.join("・")} のどれかを指定してください`, 400);
  const period = v.safeParse(RankingPeriod, c.req.query("period") ?? "all");
  if (!period.success) return c.text(RANKING_PERIOD_ERROR, 400);
  const rejected = await rejectTooManyRequests(c, "GET_RATE_LIMIT", "solo-rankings");
  if (rejected) return rejected;
  const entry = c.req.query("entry") ?? "";
  const id = /^\d+$/.test(entry) ? Number(entry) : 0;
  const result = await c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME).getSoloTop(
    mode.output,
    period.output,
    Number.isSafeInteger(id) && id > 0 ? id : undefined,
  );
  c.header("Cache-Control", "no-store");
  return c.json<SoloRankingsResponse>({ mode: mode.output, period: period.output, ...result });
});

/**
 * プレイの ID に署名する鍵。ランキングの Durable Object から isolate ごとに1回だけ読み、メモリに置く。
 * シーズン（Durable Object の名前）が変わったら読み直す
 */
let soloPlayKeyCache: { name: string; key: Promise<CryptoKey> } | undefined;

function soloPlayKey(c: Context<{ Bindings: Env }>): Promise<CryptoKey> {
  if (soloPlayKeyCache?.name !== RANKING_OBJECT_NAME) {
    const key = c.executionCtx.exports.Ranking.getByName(RANKING_OBJECT_NAME)
      .soloPlayKey()
      .then(importSoloPlayKey);
    soloPlayKeyCache = { name: RANKING_OBJECT_NAME, key };
    // 読めなかったら、次の呼び出しで読み直す
    key.catch(() => {
      if (soloPlayKeyCache?.key === key) soloPlayKeyCache = undefined;
    });
  }
  return soloPlayKeyCache.key;
}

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
