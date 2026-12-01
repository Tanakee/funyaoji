import * as v from "valibot";
import { InputMethod, Mode } from "./messages.ts";
import { RankingEntry } from "./ranking.ts";
import { TeamName } from "./team-name.ts";

export { RankingEntry, RANKING_TOP_COUNT } from "./ranking.ts";
export { TeamName, TEAM_NAME_MAX_LENGTH } from "./team-name.ts";

/** POST /api/rooms のレスポンス */
export const CreateRoomResponse = v.object({ roomCode: v.string() });
export type CreateRoomResponse = v.InferOutput<typeof CreateRoomResponse>;

// ランキング。決めた値の理由は docs/design.md の「ランキング」

/** 受け付けるタイムの上限（ミリ秒）。制限時間は設けないので（Issue #81）、明らかにおかしな値を断るためだけの値 */
export const RANKING_MAX_TIME_MS = 60 * 60_000;

/** タイム（ミリ秒）。整数に丸め、1ミリ秒から上限までを受け付ける */
export const RankingTimeMs = v.pipe(
  v.number(),
  v.finite(),
  v.transform(Math.round),
  v.minValue(1),
  v.maxValue(RANKING_MAX_TIME_MS),
);

/** ルームがランキングの Durable Object に渡す形。日時は保存するときに付ける */
export const SubmitRankingRequest = v.object({
  mode: Mode,
  input: InputMethod,
  teamName: TeamName,
  timeMs: RankingTimeMs,
});
export type SubmitRankingRequest = v.InferOutput<typeof SubmitRankingRequest>;

/** GET /api/rankings のレスポンス。速い順。ランキングはモードと操作方法の組ごとに分かれる */
export const RankingsResponse = v.object({
  mode: Mode,
  input: InputMethod,
  rankings: v.array(RankingEntry),
});
export type RankingsResponse = v.InferOutput<typeof RankingsResponse>;

/** ランキングの Durable Object がルームに返す形。保存した1件と、保存したあとの上位 */
export const SubmitRankingResponse = v.object({
  entry: RankingEntry,
  rankings: v.array(RankingEntry),
});
export type SubmitRankingResponse = v.InferOutput<typeof SubmitRankingResponse>;

/**
 * POST /api/rooms で断ったときのレスポンス（429）。
 * too-many-requests は同じ IP からの連打、daily-limit はその日に作れる数を使い切ったとき
 */
export const CreateRoomRejected = v.object({
  reason: v.picklist(["too-many-requests", "daily-limit"]),
});
export type CreateRoomRejected = v.InferOutput<typeof CreateRoomRejected>;

/**
 * IP ごとの回数を超えたときのレスポンス（429）。
 * GET /api/rooms/<コード>・GET /api/rankings・WebSocket の接続で使う
 */
export const TooManyRequests = v.object({ reason: v.literal("too-many-requests") });
export type TooManyRequests = v.InferOutput<typeof TooManyRequests>;
