import type { Mode } from "../../shared/messages.ts";
import { formatTime } from "../game/format.ts";
import { MODE_LABELS } from "./program.ts";
import { theoryTimeMs } from "./resultRows.ts";

/**
 * 結果の X への投稿（docs/screens.md の「結果の投稿」）。
 * 投稿の文の案。URL の `?share=` で切り替える。a を既定にする。
 * a: タイムと順位に、「あなたは何秒で走らせられる？」の誘いを添える。b: AI の記録と比べる（AI の記録の無い種目は a）。
 * c: 短く、糸を引いたのは誰かを言う
 */
export type ShareVariant = "a" | "b" | "c";

export function parseShareVariant(search: string): ShareVariant {
  const value = new URLSearchParams(search).get("share");
  return value === "b" || value === "c" ? value : "a";
}

/** 投稿に入れる遊ぶ URL。投稿を見た人が開くのは本番なので、開発のサーバーでも本番の URL を入れる */
export const SHARE_ORIGIN = "https://funyaoji.team-sweater.workers.dev";

/** どの画面から投稿するか。4人で遊ぶスクリーンはトップ、ひとりで遊ぶページは `/solo` に誘う */
export type SharePlace = "screen" | "solo";

const SHARE_PATHS: Record<SharePlace, string> = { screen: "/", solo: "/solo" };
const HASHTAG = "#ふにゃおじ";

export interface ShareInput {
  variant: ShareVariant;
  place: SharePlace;
  mode: Mode;
  timeMs: number;
  /** ランキングに載った順位。無いとき（ひとりで遊ぶページなど）は省く */
  rank?: number;
}

/** 投稿の文。URL は含めない（X の投稿の画面と端末の共有の画面が、URL を別に受け取って足す） */
export function shareText({ variant, place, mode, timeMs, rank }: ShareInput): string {
  const label = `「${MODE_LABELS[mode]}」`;
  const time = `${formatTime(timeMs)}秒`;
  const rankNote = rank === undefined ? "" : `（ランキング${rank}位）`;

  if (variant === "b") {
    const aiTimeMs = theoryTimeMs(mode);
    if (aiTimeMs !== undefined) {
      const verdict =
        timeMs < aiTimeMs
          ? "AI に勝ちました！"
          : timeMs === aiTimeMs
            ? "AI と同タイム！"
            : `AI まであと${formatTime(timeMs - aiTimeMs)}秒。`;
      return `ふにゃおじの${label}を${time}で走りぬきました${rankNote}。AI の記録は${formatTime(aiTimeMs)}秒、${verdict}\nあなたは勝てる？ ${HASHTAG}`;
    }
  }
  if (variant === "c") {
    const who = place === "screen" ? "4人のスマホ" : "ひとりの指";
    return `おじさんが${label}を${time}で走りぬきました！${rankNote}\n糸を引いたのは${who}。 ${HASHTAG}`;
  }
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
