import { RANKING_MAX_TIME_MS, SOLO_INPUT_HZ, type SoloInputLog } from "../shared/api.ts";

export const SOLO_PLAY_TTL_MS = RANKING_MAX_TIME_MS + 60_000;
const SOLO_EARLY_TOLERANCE_MS = 2_000;
const SOLO_LATE_TOLERANCE_MS = 5_000;

export function judgeSoloTime({
  startedAt,
  now,
  timeMs,
}: {
  startedAt: number;
  now: number;
  timeMs: number;
}): { ok: true; elapsedMs: number } | { ok: false; reason: "time-mismatch"; elapsedMs: number } {
  const elapsedMs = now - startedAt;
  if (timeMs > elapsedMs + SOLO_EARLY_TOLERANCE_MS || elapsedMs > timeMs + SOLO_LATE_TOLERANCE_MS) {
    return { ok: false, reason: "time-mismatch", elapsedMs };
  }
  return { ok: true, elapsedMs };
}

export function validSoloInputs({ steps }: SoloInputLog, timeMs: number): boolean {
  if (steps[0]?.[0] !== 0) return false;
  const maxStep = Math.ceil(timeMs / 1000 / (1 / SOLO_INPUT_HZ));
  return steps.every(([step], i) => step <= maxStep && (i === 0 || step > steps[i - 1]![0]));
}
