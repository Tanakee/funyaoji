// 表の作り直しを、Node.js の SQLite で確かめる。Durable Object の中の SQLite には、前の形の表を置けないため
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vite-plus/test";
import { boardKeys } from "./ranking-board.ts";
import { setUpRankingTable, setUpSoloTables, type RunSql } from "./ranking-table.ts";

function open(): { db: DatabaseSync; run: RunSql } {
  const db = new DatabaseSync(":memory:");
  return { db, run: (query) => db.prepare(query).all() };
}

describe("setUpRankingTable", () => {
  test("空から表を作る。2回呼んでもよい", () => {
    const { db, run } = open();
    setUpRankingTable(run);
    setUpRankingTable(run);
    db.prepare(
      "INSERT INTO rankings (mode, team_name, time_ms, created_at) VALUES ('hard', 'a', 1, 1)",
    ).run();
    expect(db.prepare("SELECT mode, input FROM rankings").all()).toEqual([
      { mode: "hard", input: "tilt" },
    ]);
  });

  test("「10m」と input の無かったころの記録を、ノーマルモードの傾きの記録にする", () => {
    const { db, run } = open();
    db.exec(`
      CREATE TABLE rankings (
        id INTEGER PRIMARY KEY,
        mode TEXT NOT NULL,
        team_name TEXT NOT NULL,
        time_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX rankings_order ON rankings (mode, time_ms, id);
      INSERT INTO rankings (mode, team_name, time_ms, created_at) VALUES ('10m', 'a', 2000, 1);
      INSERT INTO rankings (mode, team_name, time_ms, created_at) VALUES ('10m', 'b', 1000, 2);
    `);
    setUpRankingTable(run);
    expect(
      db.prepare("SELECT mode, input, team_name FROM rankings ORDER BY time_ms, id").all(),
    ).toEqual([
      { mode: "normal", input: "tilt", team_name: "b" },
      { mode: "normal", input: "tilt", team_name: "a" },
    ]);
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'rankings' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(indexes).toEqual(["rankings_all", "rankings_day", "rankings_week"]);
    expect(run("SELECT day_key, week_key, all_key FROM rankings WHERE id = 1")).toEqual([
      { day_key: 0, week_key: 0, all_key: 0 },
    ]);
  });

  test("input のある表の「10m」の記録は、操作方法を変えずにノーマルモードにする", () => {
    const { db, run } = open();
    // 期間を分ける前の表（input はあり、期間の列は無い）
    db.exec(`
      CREATE TABLE rankings (
        id INTEGER PRIMARY KEY,
        mode TEXT NOT NULL,
        input TEXT NOT NULL DEFAULT 'tilt',
        team_name TEXT NOT NULL,
        time_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO rankings (mode, input, team_name, time_ms, created_at) VALUES ('10m', 'camera', 'c', 1, 1);
      INSERT INTO rankings (mode, input, team_name, time_ms, created_at) VALUES ('hard', 'tilt', 'h', 1, 2);
    `);
    setUpRankingTable(run);
    expect(db.prepare("SELECT mode, input, team_name FROM rankings ORDER BY id").all()).toEqual([
      { mode: "normal", input: "camera", team_name: "c" },
      { mode: "hard", input: "tilt", team_name: "h" },
    ]);
  });
});

test("期間の列がある表では、起動のたびに表を全件読む書き換えを流さない", () => {
  const { run } = open();
  setUpRankingTable(run);
  const queries: string[] = [];
  setUpRankingTable((query) => {
    queries.push(query);
    return run(query);
  });
  expect(queries.filter((query) => query.includes("'10m'"))).toEqual([]);
});

test("ひとり用の表と索引を用意する。2回目も記録と4人用の表が残る", () => {
  const { db, run } = open();
  setUpRankingTable(run);
  setUpSoloTables(run);
  db.exec(`
    INSERT INTO solo_used_plays VALUES ('a', 1);
    INSERT INTO solo_rankings (id, mode, name, time_ms, created_at) VALUES (1, 'normal', '一人', 200, 2);
    INSERT INTO solo_inputs VALUES (1, '{"steps":[]}');
    INSERT INTO rankings (mode, team_name, time_ms, created_at) VALUES ('normal', '四人', 100, 2);
  `);
  setUpSoloTables(run);
  expect(db.prepare("SELECT started_at FROM solo_used_plays WHERE nonce = 'a'").get()).toEqual({
    started_at: 1,
  });
  expect(
    db.prepare("SELECT name, inputs FROM solo_rankings JOIN solo_inputs ON id = ranking_id").get(),
  ).toEqual({
    name: "一人",
    inputs: '{"steps":[]}',
  });
  expect(db.prepare("SELECT team_name FROM rankings").get()).toEqual({ team_name: "四人" });
  expect(
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name LIKE 'solo_%' ORDER BY name",
      )
      .all(),
  ).toEqual([
    { name: "solo_rankings_all" },
    { name: "solo_rankings_day" },
    { name: "solo_rankings_week" },
  ]);
  db.close();
});

test("古いソロ記録を日本時間で埋め、外れた枠は再起動しても復活させない", () => {
  const { db, run } = open();
  const now = Date.parse("2026-11-29T15:00:00Z");
  db.exec(`
    CREATE TABLE solo_rankings (
      id INTEGER PRIMARY KEY, mode TEXT NOT NULL, name TEXT NOT NULL,
      time_ms INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX solo_rankings_order ON solo_rankings (mode, time_ms, id);
  `);
  db.prepare("INSERT INTO solo_rankings VALUES (1, 'normal', '一人', 100, ?)").run(now);
  setUpSoloTables(run);
  const { day, week } = boardKeys(now);
  expect(run("SELECT day_key, week_key, all_key FROM solo_rankings")).toEqual([
    { day_key: day, week_key: week, all_key: 0 },
  ]);
  run("UPDATE solo_rankings SET day_key = NULL, all_key = NULL");
  setUpSoloTables(run);
  expect(run("SELECT day_key, week_key, all_key FROM solo_rankings")).toEqual([
    { day_key: null, week_key: week, all_key: null },
  ]);
  expect(run("SELECT name FROM sqlite_master WHERE name = 'solo_rankings_order'")).toEqual([]);
  db.close();
});
