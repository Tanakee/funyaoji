import * as v from "valibot";
import { RankingTimeMs, type SubmitRankingRequest } from "../shared/api.ts";
import type { InputMethod, Mode, PlayResult, RankingRejectReason } from "../shared/messages.ts";

/** ルームがカウントダウン付きの playing を受け取ったときに記録するプレイ */
export type Play = {
  /** サーバーの時計の GO! の時刻（ミリ秒）。COUNTDOWN_ENDS_AT_KEY と同じ値 */
  goAt: number;
  mode: Mode;
  input: InputMethod;
  /** カウントダウンを受け取ったときに、4つの関節が、開いた接続のスマホで埋まっていたか */
  fullAtStart: boolean;
  /** このプレイの result を受け取った */
  ended?: true;
};

/**
 * スクリーンが、ゴールしてから result を送るまでに FINISH を出す時間。
 * src/screen/ui/session.ts の FINISH_MS とそろえる（サーバーに画面のコードを入れないため、写して持つ）
 */
const SCREEN_FINISH_MS = 2_000;
/** スクリーンの GO! がルームの GO! より早くなる片道の遅延を許す */
const RANKING_EARLY_TOLERANCE_MS = 1_000;
/** FINISH の表示、ゴール直前のスロー、result が届くまでの遅延を許す */
const RANKING_LATE_TOLERANCE_MS = 7_000;

/** ゴールのタイムを、ルームが記録したプレイと突き合わせる */
export function judgeRanking({
  play,
  result,
  teamName,
  now,
  screenConnectedAt,
}: {
  play: Play | undefined;
  result: PlayResult;
  teamName: string | undefined;
  now: number;
  screenConnectedAt: number;
}):
  | { ok: true; request: SubmitRankingRequest; elapsedMs: number }
  | { ok: false; reason: RankingRejectReason; elapsedMs?: number } {
  if (play === undefined) return { ok: false, reason: "not-playing" };
  if (play.ended) return { ok: false, reason: "duplicate" };
  if (!play.fullAtStart) return { ok: false, reason: "phones-missing" };
  if (teamName === undefined) return { ok: false, reason: "no-team-name" };
  const time = v.safeParse(RankingTimeMs, result.outcome === "goal" ? result.timeMs : undefined);
  if (!time.success) return { ok: false, reason: "invalid-time" };

  const timeMs = time.output;
  const elapsedMs = now - play.goAt;
  // ゴールしてから FINISH を出し終えるまで、result は届かない。タイムのぶん待たずに送った記録は断る。
  // プレイの途中でスクリーンがつなぎ直したなら、result が遅れて届いてもよい
  if (
    timeMs + SCREEN_FINISH_MS > elapsedMs + RANKING_EARLY_TOLERANCE_MS ||
    (screenConnectedAt <= play.goAt && elapsedMs > timeMs + RANKING_LATE_TOLERANCE_MS)
  ) {
    return { ok: false, reason: "time-mismatch", elapsedMs };
  }
  return { ok: true, request: { mode: play.mode, input: play.input, teamName, timeMs }, elapsedMs };
}

const theoryTimes = import.meta.glob<number>("../screen/game/ai/theory/*.json", {
  eager: true,
  import: "timeMs",
});

export function theoryTimeMs(mode: Mode): number | undefined {
  return theoryTimes[`../screen/game/ai/theory/${mode}.json`];
}
