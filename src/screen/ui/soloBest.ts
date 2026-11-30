import type { Mode, PlayResult } from "../../shared/messages.ts";
import { GOAL_M } from "../game/index.ts";

export type SoloBest = { kind: "goal"; timeMs: number } | { kind: "distance"; distanceM: number };

interface SoloBestRead {
  best: SoloBest | undefined;
  storage: "ok" | "unavailable";
}

export interface SoloRecord extends SoloBestRead {
  isNew: boolean;
}

const keyOf = (mode: Mode) => `funyaoji:solo-best:${mode}`;

/** 形が合っていても、走りで出ない値（0秒のゴール、ゴールより先の距離など）は無いものとして扱う */
function parseBest(value: string | null): SoloBest | undefined {
  if (value === null) return;
  try {
    const best = JSON.parse(value) as Partial<SoloBest> | null;
    if (best?.kind === "goal" && Number.isSafeInteger(best.timeMs) && best.timeMs! > 0)
      return { kind: "goal", timeMs: best.timeMs! };
    if (
      best?.kind === "distance" &&
      typeof best.distanceM === "number" &&
      best.distanceM >= 0 &&
      best.distanceM < GOAL_M
    )
      return { kind: "distance", distanceM: best.distanceM };
  } catch {
    // 壊れた記録は読み飛ばす
  }
}

export function readSoloBest(getStorage: () => Storage, mode: Mode): SoloBestRead {
  try {
    return { best: parseBest(getStorage().getItem(keyOf(mode))), storage: "ok" };
  } catch {
    return { best: undefined, storage: "unavailable" };
  }
}

export function soloBestOf(result: PlayResult): SoloBest | undefined {
  if (result.outcome === "disconnected") return;
  return result.outcome === "goal"
    ? { kind: "goal", timeMs: result.timeMs }
    : { kind: "distance", distanceM: Math.max(0, result.distanceM) };
}

export function recordSoloResult(
  getStorage: () => Storage,
  mode: Mode,
  result: PlayResult,
): SoloRecord & { previous: SoloBest | undefined } {
  const { best: previous, storage } = readSoloBest(getStorage, mode);
  const next = soloBestOf(result);
  const better =
    next !== undefined &&
    (previous === undefined ||
      (next.kind === "goal"
        ? previous.kind === "distance" || next.timeMs < previous.timeMs
        : previous.kind === "distance" && next.distanceM > previous.distanceM));
  if (storage === "ok" && better) {
    try {
      getStorage().setItem(keyOf(mode), JSON.stringify(next));
      return { previous, best: next, isNew: true, storage };
    } catch {
      return { previous, best: previous, isNew: false, storage: "unavailable" };
    }
  }
  return { previous, best: previous, isNew: false, storage };
}
