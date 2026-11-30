import type { Mode } from "../../../shared/messages.ts";
import type { InputRecord } from "./record.ts";

const records = import.meta.glob<InputRecord & { timeMs: number }>("./theory/*.json", {
  eager: true,
  import: "default",
});

export function theoryRecord(mode: Mode): (InputRecord & { timeMs: number }) | undefined {
  return records[`./theory/${mode}.json`];
}
