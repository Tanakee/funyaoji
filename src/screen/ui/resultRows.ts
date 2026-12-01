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
  around,
  aiTimeMs,
  limit = 5,
  aroundTop = limit,
}: {
  rankings: readonly RankingEntry[];
  entry?: RankingEntry;
  around?: readonly RankingEntry[];
  aiTimeMs?: number;
  limit?: number;
  aroundTop?: number;
}): RankingRow[] {
  const teamRow = ({ rank, teamName, timeMs, createdAt }: RankingEntry) => ({
    kind: "team" as const,
    rank,
    teamName,
    timeMs,
    current: entry?.createdAt === createdAt && entry.rank === rank,
  });
  const top = rankings.slice(0, limit).map(teamRow);
  const rows: RankingRow[] = [...top];
  if (entry && !top.some((row) => row.current)) {
    if (around?.length) {
      rows.splice(aroundTop);
      const lastRank = top.slice(0, aroundTop).at(-1)?.rank ?? 0;
      if (around[0].rank > lastRank + 1) rows.push({ kind: "gap" });
      rows.push(...around.filter((row) => row.rank > lastRank).map(teamRow));
    } else {
      rows.push({ kind: "gap" }, teamRow(entry));
    }
  }
  if (aiTimeMs !== undefined) {
    const index = rows.findIndex((row) => row.kind === "team" && row.timeMs > aiTimeMs);
    rows.splice(index === -1 ? rows.length : index, 0, { kind: "ai", timeMs: aiTimeMs });
  }
  return rows;
}
