// HUD に出す数の書き方

/** 距離（m）。小数 1 桁で、後ろに進んでも表示は 0.0 を下回らない */
export function formatDistance(distanceM: number): string {
  return Math.max(0, distanceM).toFixed(1);
}

/** タイム（ms）を、秒の小数 2 桁で */
export function formatTime(elapsedMs: number): string {
  return (elapsedMs / 1000).toFixed(2);
}
