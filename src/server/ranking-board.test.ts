import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { RANKING_PERIODS } from "../shared/api.ts";
import {
  boardKeys,
  jstDay,
  jstWeek,
  readRankingBoard,
  saveRankingBoards,
  sweepRankingBoards,
  type RankingSql,
} from "./ranking-board.ts";
import { setUpRankingTable, setUpSoloTables } from "./ranking-table.ts";

const MONDAY = Date.parse("2026-11-29T15:00:00Z");
const DAY_MS = 86_400_000;
const KEEP = 3;

test("日本時間の月曜0時に日も週も切り替わる", () => {
  const sunday = jstDay(MONDAY - 1);
  const monday = jstDay(MONDAY);
  expect(monday).toBe(sunday + 1);
  expect(jstWeek(monday)).toBe(jstWeek(sunday) + 1);
  expect(jstDay(MONDAY + DAY_MS - 1)).toBe(monday);
  expect(jstDay(MONDAY + DAY_MS)).toBe(monday + 1);
  expect(jstWeek(monday + 6)).toBe(jstWeek(monday));
  expect(jstWeek(monday + 7)).toBe(jstWeek(monday) + 1);
});

test.each(["rankings", "solo_rankings"] as const)(
  "%s の今日と今週の枠は、速い過去の記録で埋まらない",
  (table) => {
    using db = new DatabaseSync(":memory:");
    const run: RankingSql = <Row>(query: string, ...params: (string | number)[]) =>
      db.prepare(query).all(...params) as Row[];
    setUpRankingTable(run);
    setUpSoloTables(run);
    const solo = table === "solo_rankings";
    const partition = solo
      ? ({ mode: "normal" } as const)
      : ({ mode: "normal", input: "tilt" } as const);
    let id = 0;
    function save(timeMs: number, now: number) {
      const keys = boardKeys(now);
      const row = { id: ++id, name: `走者${id}`, time_ms: timeMs, created_at: now };
      const values = [row.id, partition.mode, row.name, timeMs, now, keys.day, keys.week, keys.all];
      if (solo) {
        run("INSERT INTO solo_rankings VALUES (?, ?, ?, ?, ?, ?, ?, ?)", ...values);
        run("INSERT INTO solo_inputs VALUES (?, ?)", row.id, "{}");
      } else {
        run("INSERT INTO rankings VALUES (?, ?, 'tilt', ?, ?, ?, ?, ?, ?)", ...values);
      }
      const boards = saveRankingBoards(run, partition, row, keys, KEEP);
      for (const period of RANKING_PERIODS) {
        expect(boards[period].rankings.length).toBeLessThanOrEqual(KEEP);
      }
      return boards;
    }
    for (const time of [1000, 2000, 3000]) save(time, MONDAY - 8 * DAY_MS);

    const first = save(4000, MONDAY);
    expect(first.day.entry.rank).toBe(1);
    expect(first.week.entry.rank).toBe(1);
    expect(first.all.entry.rank).toBe(4);
    expect(first.all.around.map((row) => [row.rank, row.timeMs])).toEqual([
      [2, 2000],
      [3, 3000],
      [4, 4000],
    ]);
    expect(run(`SELECT all_key FROM ${table} WHERE id = 4`)).toEqual([{ all_key: null }]);

    save(4500, MONDAY);
    save(4500, MONDAY);
    const excess = save(4500, MONDAY);
    for (const period of ["day", "week"] as const) {
      expect(excess[period].rankings.map((row) => row.teamName)).toEqual([
        "走者4",
        "走者5",
        "走者6",
      ]);
      expect(excess[period].entry.rank).toBe(4);
      expect(excess[period].around.map((row) => [row.rank, row.teamName])).toEqual([
        [2, "走者5"],
        [3, "走者6"],
        [4, "走者7"],
      ]);
    }
    expect(excess.all.rankings.map((row) => row.timeMs)).toEqual([1000, 2000, 3000]);
    expect(run(`SELECT id FROM ${table} WHERE id = 7`)).toEqual([]);
    if (solo) {
      expect(run("SELECT ranking_id FROM solo_inputs WHERE ranking_id = 7")).toEqual([]);
      const keys = boardKeys(MONDAY);
      const day = readRankingBoard(run, partition, "day", keys.day, 5);
      expect(day.entry).toMatchObject({ id: 5, rank: 2 });
      expect(day.around?.map((row) => row.teamName)).toEqual(["走者4", "走者5", "走者6"]);
      expect(readRankingBoard(run, partition, "all", keys.all, 5).entry).toBeUndefined();
    }

    const tomorrow = boardKeys(MONDAY + DAY_MS);
    sweepRankingBoards(run, tomorrow);
    expect(readRankingBoard(run, partition, "day", tomorrow.day).rankings).toEqual([]);
    expect(readRankingBoard(run, partition, "week", tomorrow.week).rankings).toHaveLength(KEEP);
    const tuesday = save(5000, MONDAY + DAY_MS);
    expect(tuesday.day.entry.rank).toBe(1);
    expect(tuesday.week.entry.rank).toBe(4);
    expect(tuesday.all.entry.rank).toBe(4);
    expect(run(`SELECT id FROM ${table} WHERE id = 8`)).toEqual([{ id: 8 }]);
    sweepRankingBoards(run, boardKeys(MONDAY + 2 * DAY_MS));
    expect(run(`SELECT id FROM ${table} WHERE id = 8`)).toEqual([]);
    if (solo) {
      expect(run("SELECT ranking_id FROM solo_inputs WHERE ranking_id = 8")).toEqual([]);
    }

    sweepRankingBoards(run, boardKeys(MONDAY + 7 * DAY_MS));
    expect(run(`SELECT id FROM ${table} ORDER BY id`)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    if (solo) {
      expect(run("SELECT ranking_id FROM solo_inputs ORDER BY ranking_id")).toEqual([
        { ranking_id: 1 },
        { ranking_id: 2 },
        { ranking_id: 3 },
      ]);
    }
  },
);
