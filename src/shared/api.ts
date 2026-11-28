import * as v from "valibot";
import { InputMethod, Mode } from "./messages.ts";
import { TeamName } from "./team-name.ts";

export { TeamName, TEAM_NAME_MAX_LENGTH } from "./team-name.ts";

export const PingResponse = v.object({ count: v.number() });
export type PingResponse = v.InferOutput<typeof PingResponse>;

/** POST /api/rooms のレスポンス */
export const CreateRoomResponse = v.object({ roomCode: v.string() });
export type CreateRoomResponse = v.InferOutput<typeof CreateRoomResponse>;

// ランキング（POST /api/rankings・GET /api/rankings）。決めた値の理由は docs/design.md の「ランキング」

/** 受け付けるタイムの上限（ミリ秒）。制限時間は設けないので（Issue #81）、明らかにおかしな値を断るためだけの値 */
export const RANKING_MAX_TIME_MS = 60 * 60_000;
/** 上位として返す件数 */
export const RANKING_TOP_COUNT = 10;

/** タイム（ミリ秒）。整数に丸め、1ミリ秒から上限までを受け付ける */
export const RankingTimeMs = v.pipe(
  v.number(),
  v.finite(),
  v.transform(Math.round),
  v.minValue(1),
  v.maxValue(RANKING_MAX_TIME_MS),
);

/** POST /api/rankings のリクエスト。日時はサーバーが付ける */
export const SubmitRankingRequest = v.object({
  mode: Mode,
  input: InputMethod,
  teamName: TeamName,
  timeMs: RankingTimeMs,
});
/** 送る前の形（正規化と丸めの前） */
export type SubmitRankingInput = v.InferInput<typeof SubmitRankingRequest>;
/** 検査して整えたあとの形 */
export type SubmitRankingRequest = v.InferOutput<typeof SubmitRankingRequest>;

/** ランキングの1件。rank は1から始まる順位。createdAt は保存した時刻（ミリ秒） */
export const RankingEntry = v.object({
  rank: v.number(),
  teamName: v.string(),
  timeMs: v.number(),
  createdAt: v.number(),
});
export type RankingEntry = v.InferOutput<typeof RankingEntry>;

/** GET /api/rankings のレスポンス。速い順。ランキングはモードと操作方法の組ごとに分かれる */
export const RankingsResponse = v.object({
  mode: Mode,
  input: InputMethod,
  rankings: v.array(RankingEntry),
});
export type RankingsResponse = v.InferOutput<typeof RankingsResponse>;

/** POST /api/rankings のレスポンス。保存した1件と、保存したあとの上位 */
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

/** IP ごとの回数を超えたときのレスポンス（429）。POST /api/rankings が断るのはこれだけ */
export const TooManyRequests = v.object({ reason: v.literal("too-many-requests") });
export type TooManyRequests = v.InferOutput<typeof TooManyRequests>;
