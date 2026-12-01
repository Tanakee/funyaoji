import * as v from "valibot";
import { InputMethod, JOINTS, Mode } from "./messages.ts";
import { RankingBoards, RankingEntry, RankingPeriod } from "./ranking.ts";
import { TeamName } from "./team-name.ts";

export {
  RankingBoard,
  RankingBoards,
  RankingEntry,
  RankingPeriod,
  RANKING_PERIODS,
  RANKING_PERIOD_LABELS,
  RANKING_TOP_COUNT,
} from "./ranking.ts";
export { TeamName, TEAM_NAME_MAX_LENGTH } from "./team-name.ts";

/** POST /api/rooms のレスポンス */
export const CreateRoomResponse = v.object({ roomCode: v.string(), screenToken: v.string() });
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
  period: RankingPeriod,
  rankings: v.array(RankingEntry),
});
export type RankingsResponse = v.InferOutput<typeof RankingsResponse>;

/** ランキングの Durable Object がルームに返す形。今日・今週・全部の、保存した1件の順位と、保存したあとの上位と、前後の記録 */
export const SubmitRankingResponse = v.object({
  boards: RankingBoards,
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

export const SOLO_INPUT_HZ = 240;
/**
 * 入力の記録の件数の上限。Workers の無料プランの CPU（1回10ms）で、本文を読んで検査し終えるため。
 * 手元の Node で、6,000件の検査は約4ms。ふつうの走りは1秒に20件前後（11秒の走りで185件）
 */
export const SOLO_INPUT_MAX_STEPS = 6_000;
/** ゴールの本文の上限（バイト）。1件は値によって約90バイトになる */
export const SOLO_FINISH_MAX_BYTES = 600_000;
const SoloInputValue = v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1));
const SoloEntryId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

export const SoloInputLog = v.object({
  hz: v.literal(SOLO_INPUT_HZ),
  joints: v.strictTuple([
    v.literal(JOINTS[0]),
    v.literal(JOINTS[1]),
    v.literal(JOINTS[2]),
    v.literal(JOINTS[3]),
  ]),
  steps: v.pipe(
    v.array(
      v.strictTuple([
        v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
        SoloInputValue,
        SoloInputValue,
        SoloInputValue,
        SoloInputValue,
      ]),
    ),
    v.minLength(1),
    v.maxLength(SOLO_INPUT_MAX_STEPS),
  ),
});
export type SoloInputLog = v.InferOutput<typeof SoloInputLog>;

export const FinishSoloPlayRequest = v.object({
  name: TeamName,
  timeMs: RankingTimeMs,
  inputs: SoloInputLog,
});
export type FinishSoloPlayRequest = v.InferOutput<typeof FinishSoloPlayRequest>;

export const SoloRankingEntry = v.object({ ...RankingEntry.entries, id: SoloEntryId });
export type SoloRankingEntry = v.InferOutput<typeof SoloRankingEntry>;

export const StartSoloPlayRequest = v.object({ mode: Mode });
export type StartSoloPlayRequest = v.InferOutput<typeof StartSoloPlayRequest>;

/** プレイの ID。中身はサーバーが確かめる（src/server/solo-ranking.ts の signSoloPlay） */
export const StartSoloPlayResponse = v.object({ playId: v.pipe(v.string(), v.maxLength(200)) });
export type StartSoloPlayResponse = v.InferOutput<typeof StartSoloPlayResponse>;

export const SoloSavedResponse = v.object({
  entry: SoloRankingEntry,
  boards: RankingBoards,
});
export type SoloSavedResponse = v.InferOutput<typeof SoloSavedResponse>;

export const SoloRejectedResponse = v.object({
  reason: v.picklist(["unknown-play", "too-fast", "time-mismatch", "invalid-inputs"]),
});
export type SoloRejectedResponse = v.InferOutput<typeof SoloRejectedResponse>;

export const SoloRankingsResponse = v.object({
  mode: Mode,
  period: RankingPeriod,
  rankings: v.array(RankingEntry),
  entry: v.optional(SoloRankingEntry),
  around: v.optional(v.array(RankingEntry)),
});
export type SoloRankingsResponse = v.InferOutput<typeof SoloRankingsResponse>;
