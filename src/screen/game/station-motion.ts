import type { GameResult } from "./types.ts";

export const STATION_NOTICE = {
  goal: "駆け込み乗車は\nおやめください",
  impact: "ドアが閉まります",
} as const;

export const STATION_DEPARTURE_DELAY_MS = 800;
const CLOSE_MS = 350;
const DEPARTURE_ACCELERATION = 6;

export function stationMotion(outcome: GameResult["outcome"] | undefined, elapsedMs: number) {
  const goal = outcome === "goal";
  const closingAt = goal ? 150 : 100;
  // ゴールの札は、上の中央の FINISH が消えてから（0.9 秒）出す
  const noticeAt = goal ? 950 : 0;
  const progress = outcome ? Math.min(1, Math.max(0, (elapsedMs - closingAt) / CLOSE_MS)) : 0;
  const close = 1 - (1 - progress) ** 3;
  const departureS =
    !outcome || goal ? 0 : Math.max(0, elapsedMs - STATION_DEPARTURE_DELAY_MS) / 1000;
  return {
    door:
      progress === 0
        ? ("open" as const)
        : progress === 1
          ? ("closed" as const)
          : ("closing" as const),
    close,
    trainX: 0.5 * DEPARTURE_ACCELERATION * departureS ** 2,
    notice: outcome && elapsedMs >= noticeAt ? STATION_NOTICE[goal ? "goal" : "impact"] : undefined,
    noticeAgeMs: elapsedMs - noticeAt,
  };
}
