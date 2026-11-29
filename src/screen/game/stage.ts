import type { Mode } from "../../shared/messages.ts";

export type Stage = "schoolyard" | "station";

export function stageOf(mode: Mode): Stage {
  return mode === "station" ? "station" : "schoolyard";
}
