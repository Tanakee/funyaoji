import type { PlayResult } from "../shared/messages.ts";
import { SPEECH_LINES } from "../shared/speech-lines.ts";

export function resultSpeech(result: PlayResult): string | undefined {
  if (result.outcome === "disconnected") return undefined;
  const lines = SPEECH_LINES[result.outcome];
  const value = result.outcome === "goal" ? result.timeMs : result.distanceM * 10;
  return lines[wrapIndex(Math.round(value), lines.length)];
}

function wrapIndex(value: number, length: number): number {
  return ((value % length) + length) % length;
}
