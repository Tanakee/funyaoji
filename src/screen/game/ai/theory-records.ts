import type { Mode } from "../../../shared/messages.ts";
import type { InputRecord } from "./record.ts";

// 文字列で読み、ここで JSON にする。JSON のまま読むと、タイムだけを読む結果の画面（resultRows.ts）と同じモジュールになり、
// 入力の列が /screen のバンドルにも入る
const sources = import.meta.glob<string>("./theory/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
});

const records = new Map<string, InputRecord & { timeMs: number }>();

/** 理論値の記録（theory/<モード>.json）。記録の無いモードは undefined */
export function theoryRecord(mode: Mode): (InputRecord & { timeMs: number }) | undefined {
  const source = sources[`./theory/${mode}.json`];
  if (source === undefined) return undefined;
  let record = records.get(mode);
  if (!record) {
    record = JSON.parse(source) as InputRecord & { timeMs: number };
    records.set(mode, record);
  }
  return record;
}
