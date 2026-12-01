import {
  RANKING_PERIODS,
  RANKING_TOP_COUNT,
  type RankingEntry,
  type RankingPeriod,
  type SoloRankingEntry,
} from "../shared/api.ts";
import type { InputMethod, Mode } from "../shared/messages.ts";

export type RankingSql = <Row extends Record<string, string | number | null>>(
  query: string,
  ...params: (string | number)[]
) => Row[];

export const RANKING_KEEP_COUNT = 1000;

export function jstDay(ms: number): number {
  return Math.floor((ms + 9 * 3600_000) / 86_400_000);
}

export function jstWeek(day: number): number {
  // 1970年1月1日は木曜なので、月曜に週が切り替わるようにずらす
  return Math.floor((day + 3) / 7);
}

export function boardKeys(now: number): Record<RankingPeriod, number> {
  const day = jstDay(now);
  return { day, week: jstWeek(day), all: 0 };
}

export const BOARD_COLUMNS = { day: "day_key", week: "week_key", all: "all_key" } as const;

type Partition = { mode: Mode; input?: InputMethod };
type Row = { id: number; name: string; time_ms: number; created_at: number };

function boardQuery({ mode, input }: Partition, period: RankingPeriod, key: number) {
  const column = BOARD_COLUMNS[period];
  return input === undefined
    ? {
        table: "solo_rankings",
        name: "name",
        column,
        where: `mode = ? AND ${column} = ?`,
        params: [mode, key],
      }
    : {
        table: "rankings",
        name: "team_name",
        column,
        where: `mode = ? AND input = ? AND ${column} = ?`,
        params: [mode, input, key],
      };
}

type BoardQuery = ReturnType<typeof boardQuery>;

function rankingEntry(row: Omit<Row, "id">, rank: number): RankingEntry {
  return { rank, teamName: row.name, timeMs: row.time_ms, createdAt: row.created_at };
}

function top(run: RankingSql, { table, name, where, params }: BoardQuery): RankingEntry[] {
  return run<Omit<Row, "id">>(
    `SELECT ${name} AS name, time_ms, created_at FROM ${table} WHERE ${where} ORDER BY time_ms, id LIMIT ?`,
    ...params,
    RANKING_TOP_COUNT,
  ).map((row, index) => rankingEntry(row, index + 1));
}

function neighbors(
  run: RankingSql,
  { table, name, where, params }: BoardQuery,
  row: Row,
  entry: RankingEntry,
) {
  const select = `SELECT ${name} AS name, time_ms, created_at FROM ${table} WHERE ${where}`;
  const faster = run<Omit<Row, "id">>(
    `${select} AND (time_ms, id) < (?, ?) ORDER BY time_ms DESC, id DESC LIMIT 2`,
    ...params,
    row.time_ms,
    row.id,
  ).reverse();
  const slower = run<Omit<Row, "id">>(
    `${select} AND (time_ms, id) > (?, ?) ORDER BY time_ms, id LIMIT 2`,
    ...params,
    row.time_ms,
    row.id,
  );
  return [
    ...faster.map((neighbor, index) => rankingEntry(neighbor, entry.rank - faster.length + index)),
    entry,
    ...slower.map((neighbor, index) => rankingEntry(neighbor, entry.rank + index + 1)),
  ];
}

const EXPIRED =
  "all_key IS NULL AND (week_key IS NULL OR week_key <> ?) AND (day_key IS NULL OR day_key <> ?)";

function deleteExpired(
  run: RankingSql,
  table: BoardQuery["table"],
  keys: ReturnType<typeof boardKeys>,
  id?: number,
) {
  const where = id === undefined ? EXPIRED : `${EXPIRED} AND id = ?`;
  const params = id === undefined ? [keys.week, keys.day] : [keys.week, keys.day, id];
  const returning = table === "solo_rankings" ? " RETURNING id" : "";
  const deleted = run<{ id: number }>(`DELETE FROM ${table} WHERE ${where}${returning}`, ...params);
  for (const row of deleted) run("DELETE FROM solo_inputs WHERE ranking_id = ?", row.id);
}

export function sweepRankingBoards(run: RankingSql, keys: ReturnType<typeof boardKeys>): void {
  deleteExpired(run, "rankings", keys);
  deleteExpired(run, "solo_rankings", keys);
}

export function saveRankingBoards(
  run: RankingSql,
  partition: Partition,
  row: Row,
  keys: ReturnType<typeof boardKeys>,
  keep: number,
) {
  function saveBoard(period: RankingPeriod) {
    const board = boardQuery(partition, period, keys[period]);
    const { table, column, where, params } = board;
    const [{ size, ahead }] = run<{ size: number; ahead: number }>(
      `SELECT COUNT(*) AS size, COALESCE(SUM((time_ms, id) < (?, ?)), 0) AS ahead FROM ${table} WHERE ${where}`,
      row.time_ms,
      row.id,
      ...params,
    );
    if (size > keep) {
      const [{ id }] = run<{ id: number }>(
        `SELECT id FROM ${table} WHERE ${where} ORDER BY time_ms DESC, id DESC LIMIT 1`,
        ...params,
      );
      run(`UPDATE ${table} SET ${column} = NULL WHERE id = ?`, id);
      deleteExpired(run, table, keys, id);
    }
    // 枠から外れた記録にも、保存時点の順位と前後の記録を返す
    const entry = rankingEntry(row, ahead + 1);
    return { rankings: top(run, board), entry, around: neighbors(run, board, row, entry) };
  }

  const [day, week, all] = RANKING_PERIODS.map(saveBoard);
  return { day, week, all };
}

export function readRankingBoard(
  run: RankingSql,
  partition: Partition,
  period: RankingPeriod,
  key: number,
  entryId?: number,
): { rankings: RankingEntry[]; entry?: SoloRankingEntry; around?: RankingEntry[] } {
  const board = boardQuery(partition, period, key);
  const rankings = top(run, board);
  if (entryId === undefined) return { rankings };
  const { table, name, where, params } = board;
  const [row] = run<Row>(
    `SELECT id, ${name} AS name, time_ms, created_at FROM ${table} WHERE ${where} AND id = ?`,
    ...params,
    entryId,
  );
  if (!row) return { rankings };
  const [{ ahead }] = run<{ ahead: number }>(
    `SELECT COUNT(*) AS ahead FROM ${table} WHERE ${where} AND (time_ms, id) < (?, ?)`,
    ...params,
    row.time_ms,
    row.id,
  );
  const entry = rankingEntry(row, ahead + 1);
  return { rankings, entry: { ...entry, id: row.id }, around: neighbors(run, board, row, entry) };
}
