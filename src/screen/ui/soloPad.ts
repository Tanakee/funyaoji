import { useSyncExternalStore } from "react";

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
