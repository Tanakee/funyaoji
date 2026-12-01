// ランキングの表を作り、前の形の表を今の形に直す。
// Durable Object の SQLite（ctx.storage.sql）のほか、テストでは Node.js の SQLite にもかけられるように、
// SQL の文を1つずつ流して結果の行を返す関数だけを受け取る

import { BOARD_COLUMNS } from "./ranking-board.ts";

/** SQL の文を1つ流し、結果の行を返す */
export type RunSql = (query: string) => Record<string, unknown>[];

/**
 * 表と索引を用意する。何度呼んでもよい。
 * 同じタイムは先に保存したもの（id が小さいもの）を上にする。並べる順と同じ索引を張る。
 * id は残っている行のいちばん大きい id ＋ 1 になり、残っている行の中では保存した順に並ぶ。
 * AUTOINCREMENT は、保存のたびに sqlite_sequence にも1行書くので使わない
 */
export function setUpRankingTable(run: RunSql): void {
  run(`
    CREATE TABLE IF NOT EXISTS rankings (
      id INTEGER PRIMARY KEY,
      mode TEXT NOT NULL,
      input TEXT NOT NULL DEFAULT 'tilt',
      team_name TEXT NOT NULL,
      time_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  // ランキングは、モードと操作方法（input）の組ごとに分かれる。
  // input が無かったころの表には列を足す。それまでの記録は、すべて傾きで遊んだもの
  const hasInput = run("PRAGMA table_info(rankings)").some((column) => column.name === "input");
  if (!hasInput) run("ALTER TABLE rankings ADD COLUMN input TEXT NOT NULL DEFAULT 'tilt'");
  // モードが「10m」だけだったころの記録は、ノーマルモードの記録として扱う（docs/game.md の「ランキング」）。
  // 期間の列が無い表（期間を分ける前の表）だけで流す。mode だけでは期間ごとの部分索引を使えず、
  // 起動のたびに流すと表を全件読むため。期間を分けたあとは「10m」の記録を保存しない
  const hasBoards = run("PRAGMA table_info(rankings)").some((column) => column.name === "day_key");
  if (!hasBoards) run("UPDATE rankings SET mode = 'normal' WHERE mode = '10m'");
  run("DROP INDEX IF EXISTS rankings_order");
  run("DROP INDEX IF EXISTS rankings_order_by_input");
  setUpBoards(run, "rankings", "mode, input");
}

export function setUpSoloTables(run: RunSql): void {
  // ゴールを受け付けたプレイの ID（署名した ID の乱数の部分）。同じ ID を2回受け付けないために、期限まで残す。
  // 開始では書かない（開始は Worker が署名するだけで、Durable Object を呼ばない）
  run(`
    CREATE TABLE IF NOT EXISTS solo_used_plays (
      nonce TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL
    ) WITHOUT ROWID
  `);
  run(`
    CREATE TABLE IF NOT EXISTS solo_rankings (
      id INTEGER PRIMARY KEY,
      mode TEXT NOT NULL,
      name TEXT NOT NULL,
      time_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  run("DROP INDEX IF EXISTS solo_rankings_order");
  setUpBoards(run, "solo_rankings", "mode");
  // 順位を数えるときに入力の JSON を読まずに済むようにする
  run(`
    CREATE TABLE IF NOT EXISTS solo_inputs (
      ranking_id INTEGER PRIMARY KEY,
      inputs TEXT NOT NULL
    )
  `);
}

function setUpBoards(
  run: RunSql,
  table: "rankings" | "solo_rankings",
  partition: "mode" | "mode, input",
): void {
  const existing = run(`PRAGMA table_info(${table})`);
  const day = "(created_at + 32400000) / 86400000";
  const values = { day_key: day, week_key: `((${day}) + 3) / 7`, all_key: "0" };
  for (const [period, column] of Object.entries(BOARD_COLUMNS)) {
    // すでに列があれば、枠から外れた記録を復活させない
    if (!existing.some((info) => info.name === column)) {
      run(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER`);
      run(`UPDATE ${table} SET ${column} = ${values[column]}`);
    }
    run(
      `CREATE INDEX IF NOT EXISTS ${table}_${period} ON ${table} (${partition}, ${column}, time_ms, id) WHERE ${column} IS NOT NULL`,
    );
  }
}
