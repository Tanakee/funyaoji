import type { RankingEntry } from "../../shared/api.ts";
import type { Mode } from "../../shared/messages.ts";

const theoryTimes = import.meta.glob<number>("../game/ai/theory/*.json", {
  eager: true,
  import: "timeMs",
});

export function theoryTimeMs(mode: Mode): number | undefined {
  return theoryTimes[`../game/ai/theory/${mode}.json`];
}

export type RankingRow =
  | { kind: "team"; rank: number; teamName: string; timeMs: number; current: boolean }
  | { kind: "ai"; timeMs: number }
  | { kind: "gap" };

export function rankingRows({
  rankings,
  entry,
  aiTimeMs,
  limit = 5,
}: {
  rankings: readonly RankingEntry[];
  entry?: RankingEntry;
  aiTimeMs?: number;
  limit?: number;
}): RankingRow[] {
  const top = rankings.slice(0, limit).map(({ rank, teamName, timeMs, createdAt }) => ({
    kind: "team" as const,
    rank,
    teamName,
    timeMs,
    current: entry?.createdAt === createdAt && entry.rank === rank,
  }));
  const rows: RankingRow[] = [...top];
  if (aiTimeMs !== undefined) {
    const index = top.findIndex((row) => row.timeMs > aiTimeMs);
    rows.splice(index === -1 ? top.length : index, 0, { kind: "ai", timeMs: aiTimeMs });
  }
  if (entry && !top.some((row) => row.current)) {
    const { rank, teamName, timeMs } = entry;
    rows.push({ kind: "gap" }, { kind: "team", rank, teamName, timeMs, current: true });
  }
  return rows;
}
