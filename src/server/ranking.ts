import { DurableObject } from "cloudflare:workers";
import {
  type RankingPeriod,
  type RankingEntry,
  type FinishSoloPlayRequest,
  type SoloRankingsResponse,
  type SoloRejectedResponse,
  type SoloSavedResponse,
  type SubmitRankingRequest,
  type SubmitRankingResponse,
} from "../shared/api.ts";
import type { InputMethod, Mode } from "../shared/messages.ts";
import {
  boardKeys,
  readRankingBoard,
  saveRankingBoards,
  sweepRankingBoards,
  RANKING_KEEP_COUNT,
  type RankingSql,
} from "./ranking-board.ts";
import { setUpRankingTable, setUpSoloTables } from "./ranking-table.ts";
import { theoryTimeMs } from "./room-ranking.ts";
import { judgeSoloTime, SOLO_PLAY_TTL_MS, validSoloInputs, type SoloPlay } from "./solo-ranking.ts";

/**
 * ランキングのシーズン。値を変えると、新しい名前の Durable Object になり、ランキングが空から始まる。
 * 前の値のデータは消えずに残る。空にするときは、この値を変える PR をマージする（docs/runbook.md の「ランキングを空にする」）
 */
export const RANKING_SEASON = "2026-11-30";

/** ランキングの Durable Object の名前。シーズンごとに全体で1つ */
export const RANKING_OBJECT_NAME = `rankings-${RANKING_SEASON}`;

const RANKING_SWEPT_DAY_KEY = "ranking-swept-day";
const SOLO_LAST_ENTRY_ID_KEY = "solo-last-entry-id";
const SOLO_PLAY_KEY_KEY = "solo-play-key";
/** Worker と Durable Object の時計のずれを許す幅。ID を出した時刻が、これより先なら断る */
const SOLO_CLOCK_SKEW_MS = 60_000;

type SoloFinishResult =
  | ({ ok: true; elapsedMs: number } & SoloSavedResponse)
  | ({ ok: false } & SoloRejectedResponse);

/**
 * ランキングを持つ Durable Object。シーズンごとに全体で1つ。
 * 入力の形は呼ぶ側（room.ts・index.ts）で検査する
 */
export class Ranking extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => {
      setUpRankingTable((query) => sql.exec(query).toArray());
      setUpSoloTables((query) => sql.exec(query).toArray());
    });
  }

  private readonly run: RankingSql = <Row extends Record<string, string | number | null>>(
    query: string,
    ...params: (string | number)[]
  ) => this.ctx.storage.sql.exec<Row>(query, ...params).toArray();

  private sweep(keys: ReturnType<typeof boardKeys>): void {
    const { kv } = this.ctx.storage;
    if (kv.get<number>(RANKING_SWEPT_DAY_KEY) === keys.day) return;
    sweepRankingBoards(this.run, keys);
    kv.put(RANKING_SWEPT_DAY_KEY, keys.day);
  }

  async submit({
    mode,
    input,
    teamName,
    timeMs,
  }: SubmitRankingRequest): Promise<SubmitRankingResponse> {
    const now = Date.now();
    const keys = boardKeys(now);
    return this.ctx.storage.transactionSync(() => {
      this.sweep(keys);
      const [{ id }] = this.run<{ id: number }>(
        "INSERT INTO rankings (mode, input, team_name, time_ms, created_at, day_key, week_key, all_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        mode,
        input,
        teamName,
        timeMs,
        now,
        keys.day,
        keys.week,
        keys.all,
      );
      const boards = saveRankingBoards(
        this.run,
        { mode, input },
        { id, name: teamName, time_ms: timeMs, created_at: now },
        keys,
        RANKING_KEEP_COUNT,
      );
      return { boards };
    });
  }

  async getTop(mode: Mode, input: InputMethod, period: RankingPeriod): Promise<RankingEntry[]> {
    return readRankingBoard(this.run, { mode, input }, period, boardKeys(Date.now())[period])
      .rankings;
  }

  /**
   * プレイの ID に署名する鍵。初めて呼ばれたときに作って、このシーズンの Durable Object に残す。
   * Worker は isolate ごとに1回だけ読み、開始のたびには呼ばない
   */
  async soloPlayKey(): Promise<Uint8Array> {
    const { kv } = this.ctx.storage;
    let key = kv.get<Uint8Array>(SOLO_PLAY_KEY_KEY);
    if (key === undefined) {
      key = crypto.getRandomValues(new Uint8Array(32));
      kv.put(SOLO_PLAY_KEY_KEY, key);
    }
    return key;
  }

  /** ゴールを受け付ける。play は Worker が署名を確かめたもの */
  async finishSoloPlay({
    play,
    name,
    timeMs,
    inputs,
  }: FinishSoloPlayRequest & { play: SoloPlay }): Promise<SoloFinishResult> {
    const now = Date.now();
    const { sql, kv } = this.ctx.storage;
    const { mode, startedAt, nonce } = play;
    const outcome = this.ctx.storage.transactionSync(() => {
      // 期限を過ぎた ID は、2回目かを確かめられないので断る
      if (startedAt < now - SOLO_PLAY_TTL_MS || startedAt > now + SOLO_CLOCK_SKEW_MS) {
        return { ok: false, reason: "unknown-play", mode } as const;
      }
      sql.exec("DELETE FROM solo_used_plays WHERE started_at < ?", now - SOLO_PLAY_TTL_MS);
      const used = sql.exec("SELECT 1 FROM solo_used_plays WHERE nonce = ?", nonce).toArray();
      if (used.length > 0) return { ok: false, reason: "unknown-play", mode } as const;
      // 断るときも使ったことにする（同じ ID で、タイムを変えて送り直させない）
      sql.exec("INSERT INTO solo_used_plays (nonce, started_at) VALUES (?, ?)", nonce, startedAt);
      const time = judgeSoloTime({ mode, startedAt, now, timeMs });
      if (!time.ok) return { ...time, mode };
      const { elapsedMs } = time;
      if (!validSoloInputs(inputs, timeMs)) {
        return { ok: false, reason: "invalid-inputs", mode, elapsedMs } as const;
      }

      const keys = boardKeys(now);
      this.sweep(keys);

      // 遅い記録を消したあとでも、ブラウザが覚えた ID が別の記録を指さないようにする
      const id = Math.max(now, (kv.get<number>(SOLO_LAST_ENTRY_ID_KEY) ?? 0) + 1);
      kv.put(SOLO_LAST_ENTRY_ID_KEY, id);
      sql.exec(
        "INSERT INTO solo_rankings (id, mode, name, time_ms, created_at, day_key, week_key, all_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        mode,
        name,
        timeMs,
        now,
        keys.day,
        keys.week,
        keys.all,
      );
      sql.exec(
        "INSERT INTO solo_inputs (ranking_id, inputs) VALUES (?, ?)",
        id,
        JSON.stringify(inputs),
      );
      const boards = saveRankingBoards(
        this.run,
        { mode },
        { id, name, time_ms: timeMs, created_at: now },
        keys,
        RANKING_KEEP_COUNT,
      );
      const entry = { ...boards.all.entry, id };
      return { ok: true, mode, entry, boards, elapsedMs } as const;
    });
    if (!outcome.ok) {
      const { ok, reason, ...details } = outcome;
      console.log({ event: "solo-ranking-rejected", reason, timeMs, ...details });
      return { ok, reason };
    }
    const { entry, boards, elapsedMs } = outcome;
    console.log({ event: "solo-ranking-saved", mode, timeMs, rank: entry.rank, elapsedMs });
    const aiTimeMs = theoryTimeMs(mode);
    if (aiTimeMs !== undefined && timeMs < aiTimeMs) {
      console.log({ event: "solo-ranking-faster-than-ai", mode, timeMs, aiTimeMs });
    }
    return { ok: true, entry, boards, elapsedMs };
  }

  async getSoloTop(
    mode: Mode,
    period: RankingPeriod,
    entryId?: number,
  ): Promise<Omit<SoloRankingsResponse, "mode" | "period">> {
    return readRankingBoard(this.run, { mode }, period, boardKeys(Date.now())[period], entryId);
  }
}
