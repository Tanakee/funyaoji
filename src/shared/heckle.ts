// 野次（声援と野次のスタンプ）の決まり。docs/game.md の「野次」

/** スタンプの種類。順番は、スマホのボタンの並び */
export const HECKLE_STAMPS = ["cheer", "go", "fall", "danger"] as const;
export type HeckleStamp = (typeof HECKLE_STAMPS)[number];

/** スタンプの文言 */
export const HECKLE_LABELS: Record<HeckleStamp, string> = {
  cheer: "がんばれ！",
  go: "いけー！",
  fall: "こけろ！",
  danger: "あぶない！",
};

/** 1人がスタンプを送れる間隔。スマホはこの間ボタンを押せなくする */
export const HECKLE_INTERVAL_MS = 1_000;

/**
 * サーバーが、同じ接続からのスタンプを捨てる間隔。届くまでの時間のゆらぎで、
 * スマホが1秒あけて押したものを捨てないよう、少し短くする
 */
export const HECKLE_SERVER_INTERVAL_MS = 900;

/** スクリーンにスタンプを出しておく時間 */
export const HECKLE_SHOW_MS = 3_000;

/** スクリーンに同時に出すスタンプの数。多すぎたら古いものから消す */
export const HECKLE_MAX_SHOWN = 12;

/** 1人が玉入れの玉を投げられる間隔（docs/game.md の「玉入れの玉」）。スマホはこの間、振っても投げない */
export const THROW_INTERVAL_MS = 3_000;

/** サーバーが、同じ接続からの玉を捨てる間隔。スタンプと同じく、届くまでのゆらぎのぶん少し短くする */
export const THROW_SERVER_INTERVAL_MS = 2_900;
