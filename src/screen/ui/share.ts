import { RANKING_PERIOD_LABELS, type RankingPeriod } from "../../shared/api.ts";
import type { Mode } from "../../shared/messages.ts";
import { formatTime } from "../game/format.ts";
import { MODE_LABELS } from "./program.ts";

/** 結果の X への投稿（docs/screens.md の「結果の投稿」） */

/** 投稿に入れる遊ぶ URL。投稿を見た人が開くのは本番なので、開発のサーバーでも本番の URL を入れる */
export const SHARE_ORIGIN = "https://funyaoji.team-sweater.workers.dev";

/** どの画面から投稿するか。4人で遊ぶスクリーンはトップ、ひとりで遊ぶページは `/solo` に誘う */
export type SharePlace = "screen" | "solo";

const SHARE_PATHS: Record<SharePlace, string> = { screen: "/", solo: "/solo" };
const HASHTAG = "#ふにゃおじ";

export interface ShareInput {
  place: SharePlace;
  mode: Mode;
  timeMs: number;
  /** ランキングに載った順位。無いとき（ひとりで遊ぶページなど）は省く */
  rank?: number;
  period?: RankingPeriod;
}

/**
 * 投稿の文。タイムと順位に、「あなたは何秒で走らせられる？」の誘いを添える。
 * URL は含めない（X の投稿の画面と端末の共有の画面が、URL を別に受け取って足す）
 */
export function shareText({ place, mode, timeMs, rank, period }: ShareInput): string {
  const label = `「${MODE_LABELS[mode]}」`;
  const time = `${formatTime(timeMs)}秒`;
  const periodLabel = period && period !== "all" ? `${RANKING_PERIOD_LABELS[period]}の` : "";
  const rankNote = rank === undefined ? "" : `（${periodLabel}ランキング${rank}位）`;
  const who = place === "screen" ? "4人でおじさんを操って" : "ひとりでおじさんを操って";
  return `${who}${label}を${time}で走りぬきました！${rankNote}\nあなたは何秒で走らせられる？ ${HASHTAG}`;
}

export function shareUrl(place: SharePlace): string {
  return SHARE_ORIGIN + SHARE_PATHS[place];
}

/** X の投稿の画面（下書き入り）を開くリンク。X の API とアカウントは要らない */
export function xIntentUrl(input: ShareInput): string {
  const url = new URL("https://x.com/intent/post");
  url.searchParams.set("text", shareText(input));
  url.searchParams.set("url", shareUrl(input.place));
  return url.href;
}

/**
 * 端末の共有の画面（Web Share API）を使うか。指で触る端末（スマホ・タブレット）だけで使い、PC は X の投稿の画面を開く。
 * PC のブラウザにも `navigator.share` はあるが、共有先に X が出るとは限らない
 */
export function canShareNatively(touch: boolean, data: ShareData): boolean {
  if (!touch || typeof navigator.share !== "function") return false;
  return navigator.canShare?.(data) ?? true;
}
