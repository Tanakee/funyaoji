import { describe, expect, test } from "vite-plus/test";
import { JOINTS } from "../shared/messages.ts";
import {
  importSoloPlayKey,
  judgeSoloTime,
  signSoloPlay,
  soloMinTimeMs,
  validSoloInputs,
  verifySoloPlay,
} from "./solo-ranking.ts";

describe("judgeSoloTime", () => {
  test.each([
    [3_000, true],
    [2_999, false],
    [10_000, true],
    [10_001, false],
  ])("5秒のタイムに対して経過時間が %d ms のとき、許容範囲かは %s", (elapsedMs, ok) => {
    expect(
      judgeSoloTime({ mode: "normal", startedAt: 100, now: 100 + elapsedMs, timeMs: 5_000 }),
    ).toEqual(ok ? { ok, elapsedMs } : { ok, elapsedMs, reason: "time-mismatch" });
  });

  test.each([
    ["normal", 3_401, false],
    ["normal", 3_402, true],
    ["hard", 3_722, false],
    ["hard", 3_723, true],
    // AI の記録が無いモードは、ノーマルの AI の記録を使う
    ["obstacle", 3_401, false],
    ["obstacle", 3_402, true],
    ["station", 3_401, false],
    ["station", 3_402, true],
  ] as const)(
    "%s のタイムが %d ms のとき、載せるかは %s。AI の記録の半分より速ければ too-fast",
    (mode, timeMs, ok) => {
      // 経過時間がタイムと同じ（時間の辻褄は合う）
      const judged = judgeSoloTime({ mode, startedAt: 0, now: timeMs, timeMs });
      expect(judged).toEqual(
        ok ? { ok, elapsedMs: timeMs } : { ok, elapsedMs: timeMs, reason: "too-fast" },
      );
    },
  );

  test("速すぎるタイムは、経過時間が合っていても合っていなくても too-fast", () => {
    expect(judgeSoloTime({ mode: "normal", startedAt: 0, now: 100, timeMs: 1 })).toMatchObject({
      reason: "too-fast",
    });
    expect(judgeSoloTime({ mode: "normal", startedAt: 0, now: 60_000, timeMs: 1 })).toMatchObject({
      reason: "too-fast",
    });
  });
});

describe("soloMinTimeMs", () => {
  test("AI の記録の半分。AI の記録が無いモードはノーマルと同じ", () => {
    expect(soloMinTimeMs("normal")).toBe(3_402);
    expect(soloMinTimeMs("hard")).toBe(3_723);
    expect(soloMinTimeMs("obstacle")).toBe(3_402);
    expect(soloMinTimeMs("station")).toBe(3_402);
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

describe("signSoloPlay と verifySoloPlay", () => {
  test("署名した ID からモードと時刻を読め、別の鍵や書き換えた ID は通さない", async () => {
    const key = await importSoloPlayKey(new Uint8Array(32).fill(1));
    const other = await importSoloPlayKey(new Uint8Array(32).fill(2));
    const playId = await signSoloPlay(key, "hard", 1_800_000_000_000);
    const play = await verifySoloPlay(key, playId);
    expect(play).toMatchObject({ mode: "hard", startedAt: 1_800_000_000_000 });
    expect(play?.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(await verifySoloPlay(other, playId)).toBeUndefined();
    expect(await verifySoloPlay(key, playId.replace("hard", "normal"))).toBeUndefined();
    expect(
      await verifySoloPlay(key, playId.replace("1800000000000", "1800000000001")),
    ).toBeUndefined();
    expect(await verifySoloPlay(key, "hard.1.x.y")).toBeUndefined();
    expect(await signSoloPlay(key, "hard", 1)).not.toBe(await signSoloPlay(key, "hard", 1));
  });
});
