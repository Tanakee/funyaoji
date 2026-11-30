import { useSyncExternalStore } from "react";

/**
 * ひとりで遊ぶページの、スマホの関節のボタンの見せ方（docs/screens.md の「ひとりで遊ぶ」）。
 * a: 4人で遊ぶときのスマホのプレイ中（P5）を小さくした札。手と糸と部位が、押している間の入力に合わせて動く。
 * b: 手首の布の色と部位の絵だけの札。押すと引いた手の絵に替わる。
 * c: 前の版の、キーの字（P・W・O・Q）を大きく描いた札
 */
export type SoloPad = "a" | "b" | "c";

export function parseSoloPad(search: string): SoloPad {
  const pad = new URLSearchParams(search).get("pad");
  return pad === "b" || pad === "c" ? pad : "a";
}

/**
 * 関節のボタンを親指で押す大きな札にする画面（縦向きと、高さ 480px 以下の横向き）。solo.css の同じ条件とそろえる。
 * それ以外（PC の横長の画面）は、キーの字の小さな札を下の角に置く
 */
export const PHONE_LAYOUT_QUERY =
  "(orientation: landscape) and (max-height: 480px), (orientation: portrait)";

/** 指で触る端末（キーボードを使わない）。キーの字の案内を出さない。solo.css の同じ条件とそろえる */
export const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

function subscribeQuery(query: string) {
  return (onChange: () => void) => {
    const list = matchMedia(query);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  };
}

const subscribers = new Map<string, (onChange: () => void) => () => void>();

/** メディアクエリに合っているか。向きを変えるなどで変わったら、描き直す */
export function useMediaQuery(query: string): boolean {
  let subscribe = subscribers.get(query);
  if (!subscribe) {
    subscribe = subscribeQuery(query);
    subscribers.set(query, subscribe);
  }
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

/**
 * スマホの関節のボタンに、キーの字を出すか。字を描いた札（c）だけが出す。
 * a と b は、PC の横長の画面のキーの札と、指で触らない端末（狭くした PC の画面など）の小さな字だけに残す
 */
export function showsKeyLetters(pad: SoloPad, touch: boolean): boolean {
  return pad === "c" || !touch;
}
