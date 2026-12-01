import { describe, expect, test } from "vite-plus/test";
import { JOINTS } from "../shared/messages.ts";
import { judgeSoloTime, validSoloInputs } from "./solo-ranking.ts";

describe("judgeSoloTime", () => {
  test.each([
    [3_000, true],
    [2_999, false],
    [10_000, true],
    [10_001, false],
  ])("5秒のタイムに対して経過時間が %d ms のとき、許容範囲かは %s", (elapsedMs, ok) => {
    expect(judgeSoloTime({ startedAt: 100, now: 100 + elapsedMs, timeMs: 5_000 })).toEqual(
      ok ? { ok, elapsedMs } : { ok, elapsedMs, reason: "time-mismatch" },
    );
  });
});

describe("validSoloInputs", () => {
  test.each([
    { steps: [0], ok: true },
    { steps: [0, 1, 2], ok: true },
    { steps: [], ok: false },
    { steps: [1, 2], ok: false },
    { steps: [0, 0], ok: false },
    { steps: [0, 2, 1], ok: false },
    { steps: [0, 3], ok: false },
  ])("タイム5msのとき、刻み $steps が許容範囲かは $ok", ({ steps, ok }) => {
    expect(
      validSoloInputs(
        { hz: 240, joints: [...JOINTS], steps: steps.map((step) => [step, 0, 0, 0, 0]) },
        5,
      ),
    ).toBe(ok);
  });
});
