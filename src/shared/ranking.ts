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
