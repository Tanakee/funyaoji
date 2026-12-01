import { describe, expect, test } from "vite-plus/test";
import { JOINTS } from "../shared/messages.ts";
import {
  importSoloPlayKey,
  judgeSoloTime,
  signSoloPlay,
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
