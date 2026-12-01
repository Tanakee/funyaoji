import * as v from "valibot";

/** 上位として返す件数 */
export const RANKING_TOP_COUNT = 10;

/** ランキングの1件。rank は1から始まる順位。createdAt は保存した時刻（ミリ秒） */
export const RankingEntry = v.object({
  rank: v.number(),
  teamName: v.string(),
  timeMs: v.number(),
  createdAt: v.number(),
});
export type RankingEntry = v.InferOutput<typeof RankingEntry>;

export const RANKING_PERIODS = ["day", "week", "all"] as const;
export const RankingPeriod = v.picklist(RANKING_PERIODS);
export type RankingPeriod = v.InferOutput<typeof RankingPeriod>;
export const RANKING_PERIOD_LABELS = { day: "今日", week: "今週", all: "全部" } as const;

export const RankingBoard = v.object({
  rankings: v.array(RankingEntry),
  entry: v.optional(RankingEntry),
  around: v.optional(v.array(RankingEntry)),
});
export type RankingBoard = v.InferOutput<typeof RankingBoard>;

export const RankingBoards = v.object({ day: RankingBoard, week: RankingBoard, all: RankingBoard });
export type RankingBoards = v.InferOutput<typeof RankingBoards>;
