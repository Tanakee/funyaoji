import { DurableObject } from "cloudflare:workers";
import {
  RANKING_TOP_COUNT,
  type RankingEntry,
  type FinishSoloPlayRequest,
  type SoloRankingEntry,
  type SoloRankingsResponse,
  type SoloRejectedResponse,
  type SoloSavedResponse,
  type SubmitRankingRequest,
  type SubmitRankingResponse,
} from "../shared/api.ts";
import type { InputMethod, Mode } from "../shared/messages.ts";
import { setUpRankingTable, setUpSoloTables } from "./ranking-table.ts";
import { theoryTimeMs } from "./room-ranking.ts";
import { judgeSoloTime, SOLO_PLAY_TTL_MS, validSoloInputs } from "./solo-ranking.ts";

/**
 * ランキングのシーズン。値を変えると、新しい名前の Durable Object になり、ランキングが空から始まる。
 * 前の値のデータは消えずに残る。空にするときは、この値を変える PR をマージする（docs/runbook.md の「ランキングを空にする」）
 */
export const RANKING_SEASON = "2026-11-30";

/** ランキングの Durable Object の名前。シーズンごとに全体で1つ */
export const RANKING_OBJECT_NAME = `rankings-${RANKING_SEASON}`;

/** モードと操作方法の組ごとに残す件数。超えたら遅いものから消す */
const MAX_ENTRIES_PER_MODE = 1000;

const SOLO_LAST_ENTRY_ID_KEY = "solo-last-entry-id";

type SoloRow = { id: number; name: string; time_ms: number; created_at: number };
type SoloFinishResult =
  | ({ ok: true; elapsedMs: number } & SoloSavedResponse)
  | ({ ok: false } & SoloRejectedResponse);

function soloEntry(row: SoloRow, rank: number): SoloRankingEntry {
  return {
    id: row.id,
    rank,
    teamName: row.name,
    timeMs: row.time_ms,
    createdAt: row.created_at,
  };
}

type Row = { id: number; team_name: string; time_ms: number; created_at: number };

/**
 * ランキングを持つ Durable Object。シーズンごとに全体で1つ。
 * 入力の形は呼ぶ側（room.ts・index.ts）で検査する
 */
export class Ranking extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    setUpRankingTable((query) => sql.exec(query).toArray());
    setUpSoloTables((query) => sql.exec(query).toArray());
  }

  /** 1件保存し、その順位と、保存したあとの上位を返す */
  async submit(request: SubmitRankingRequest): Promise<SubmitRankingResponse> {
    const { mode, input, teamName, timeMs } = request;
    const createdAt = Date.now();
    const sql = this.ctx.storage.sql;
    const { id } = sql
      .exec<{ id: number }>(
        "INSERT INTO rankings (mode, input, team_name, time_ms, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
        mode,
        input,
        teamName,
        timeMs,
        createdAt,
      )
      .one();
    const { ahead } = sql
      .exec<{ ahead: number }>(
        "SELECT COUNT(*) AS ahead FROM rankings WHERE mode = ? AND input = ? AND (time_ms < ? OR (time_ms = ? AND id < ?))",
        mode,
        input,
        timeMs,
        timeMs,
        id,
      )
      .one();
    // 件数を抑え、順位を数えるときに読む行が増え続けないようにする
    sql.exec(
      `DELETE FROM rankings WHERE id IN (
        SELECT id FROM rankings WHERE mode = ? AND input = ? ORDER BY time_ms, id LIMIT -1 OFFSET ?
      )`,
      mode,
      input,
      MAX_ENTRIES_PER_MODE,
    );
    const entry: RankingEntry = { rank: ahead + 1, teamName, timeMs, createdAt };
    return { entry, rankings: this.top(mode, input) };
  }

  /** 速い順に上位を返す */
  async getTop(mode: Mode, input: InputMethod): Promise<RankingEntry[]> {
    return this.top(mode, input);
  }

  async startSoloPlay(mode: Mode): Promise<{ playId: string }> {
    const now = Date.now();
    const playId = crypto.randomUUID();
    const { sql } = this.ctx.storage;
    sql.exec("DELETE FROM solo_plays WHERE started_at < ?", now - SOLO_PLAY_TTL_MS);
    sql.exec("INSERT INTO solo_plays (id, mode, started_at) VALUES (?, ?, ?)", playId, mode, now);
    return { playId };
  }

  async finishSoloPlay({
    playId,
    name,
    timeMs,
    inputs,
  }: FinishSoloPlayRequest & { playId: string }): Promise<SoloFinishResult> {
    const now = Date.now();
    const { sql, kv } = this.ctx.storage;
    const outcome = this.ctx.storage.transactionSync(() => {
      const play = sql
        .exec<{ mode: Mode; started_at: number }>(
          "SELECT mode, started_at FROM solo_plays WHERE id = ?",
          playId,
        )
        .toArray()[0];
      if (!play) return { ok: false, reason: "unknown-play" } as const;
      const { mode, started_at: startedAt } = play;
      sql.exec("DELETE FROM solo_plays WHERE id = ?", playId);
      const time = judgeSoloTime({ startedAt, now, timeMs });
      if (!time.ok) return { ...time, mode };
      const { elapsedMs } = time;
      if (!validSoloInputs(inputs, timeMs)) {
        return { ok: false, reason: "invalid-inputs", mode, elapsedMs } as const;
      }

      // 遅い記録を消したあとでも、ブラウザが覚えた ID が別の記録を指さないようにする
      const id = Math.max(now, (kv.get<number>(SOLO_LAST_ENTRY_ID_KEY) ?? 0) + 1);
      kv.put(SOLO_LAST_ENTRY_ID_KEY, id);
      sql.exec(
        "INSERT INTO solo_rankings (id, mode, name, time_ms, created_at) VALUES (?, ?, ?, ?, ?)",
        id,
        mode,
        name,
        timeMs,
        now,
      );
      sql.exec(
        "INSERT INTO solo_inputs (ranking_id, inputs) VALUES (?, ?)",
        id,
        JSON.stringify(inputs),
      );
      const rank = this.soloRank(mode, timeMs, id);
      const excess = sql
        .exec<{ id: number }>(
          "SELECT id FROM solo_rankings WHERE mode = ? ORDER BY time_ms, id LIMIT -1 OFFSET ?",
          mode,
          MAX_ENTRIES_PER_MODE,
        )
        .toArray();
      for (const row of excess) {
        sql.exec("DELETE FROM solo_inputs WHERE ranking_id = ?", row.id);
        sql.exec("DELETE FROM solo_rankings WHERE id = ?", row.id);
      }
      const entry = soloEntry({ id, name, time_ms: timeMs, created_at: now }, rank);
      return { ok: true, mode, entry, rankings: this.soloTop(mode), elapsedMs } as const;
    });
    if (!outcome.ok) {
      const { ok, reason, ...details } = outcome;
      console.log({ event: "solo-ranking-rejected", reason, timeMs, ...details });
      return { ok, reason };
    }
    const { mode, entry, rankings, elapsedMs } = outcome;
    console.log({ event: "solo-ranking-saved", mode, timeMs, rank: entry.rank, elapsedMs });
    const aiTimeMs = theoryTimeMs(mode);
    if (aiTimeMs !== undefined && timeMs < aiTimeMs) {
      console.log({ event: "solo-ranking-faster-than-ai", mode, timeMs, aiTimeMs });
    }
    return { ok: true, entry, rankings, elapsedMs };
  }

  async getSoloTop(mode: Mode, entryId?: number): Promise<Omit<SoloRankingsResponse, "mode">> {
    const rankings = this.soloTop(mode);
    if (entryId === undefined) return { rankings };
    const row = this.ctx.storage.sql
      .exec<SoloRow>(
        "SELECT id, name, time_ms, created_at FROM solo_rankings WHERE id = ? AND mode = ?",
        entryId,
        mode,
      )
      .toArray()[0];
    return row
      ? { rankings, entry: soloEntry(row, this.soloRank(mode, row.time_ms, row.id)) }
      : { rankings };
  }

  private soloRank(mode: Mode, timeMs: number, id: number): number {
    const { ahead } = this.ctx.storage.sql
      .exec<{ ahead: number }>(
        "SELECT COUNT(*) AS ahead FROM solo_rankings WHERE mode = ? AND (time_ms, id) < (?, ?)",
        mode,
        timeMs,
        id,
      )
      .one();
    return ahead + 1;
  }

  private soloTop(mode: Mode): RankingEntry[] {
    return this.ctx.storage.sql
      .exec<Omit<SoloRow, "id">>(
        "SELECT name, time_ms, created_at FROM solo_rankings WHERE mode = ? ORDER BY time_ms, id LIMIT ?",
        mode,
        RANKING_TOP_COUNT,
      )
      .toArray()
      .map((row, i) => ({
        rank: i + 1,
        teamName: row.name,
        timeMs: row.time_ms,
        createdAt: row.created_at,
      }));
  }

  private top(mode: Mode, input: InputMethod): RankingEntry[] {
    return this.ctx.storage.sql
      .exec<Row>(
        "SELECT id, team_name, time_ms, created_at FROM rankings WHERE mode = ? AND input = ? ORDER BY time_ms, id LIMIT ?",
        mode,
        input,
        RANKING_TOP_COUNT,
      )
      .toArray()
      .map((row, i) => ({
        rank: i + 1,
        teamName: row.team_name,
        timeMs: row.time_ms,
        createdAt: row.created_at,
      }));
  }
}
