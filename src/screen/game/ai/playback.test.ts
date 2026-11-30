import { expect, test, vi } from "vite-plus/test";
import { JOINTS } from "../../../shared/messages.ts";
import { NEUTRAL_INPUTS, STEP_S } from "../body.ts";
import type { JointInputs } from "../types.ts";
import { ACTION_HZ, toJointInputs } from "./observe.ts";
import { inputIndexByStep, PlaybackClock, RecordPlayback } from "./playback.ts";
import type { InputRecord } from "./record.ts";

const record: InputRecord = {
  hz: ACTION_HZ,
  joints: JOINTS,
  inputs: [
    [0.1234, 0, 0.4, 0.6],
    [0.5678, 0.8, 0, 1],
  ],
};

test("入力番号は後ろに戻らず、各入力の刻み数と合計は replay と同じ", () => {
  const count = 256;
  const indices = inputIndexByStep(count, ACTION_HZ);
  const steps = Array.from({ length: count }, () => 0);
  let prev = 0;
  for (const index of indices) {
    expect(index).toBeGreaterThanOrEqual(prev);
    steps[index]++;
    prev = index;
  }
  let pending = 0;
  let total = 0;
  for (const actual of steps) {
    expect(actual).toBeGreaterThanOrEqual(7);
    expect(actual).toBeLessThanOrEqual(9);
    pending += 1 / ACTION_HZ;
    let ticks = 0;
    while (pending >= STEP_S) {
      pending -= STEP_S;
      ticks++;
    }
    expect(actual).toBe(ticks);
    total += ticks;
  }
  expect(indices.length).toBe(total);
});

test("刻みの入力は丸めて関節の順に渡す。記録の外には入力が無い", () => {
  const playback = new RecordPlayback(record);
  expect(playback.inputsAt(0)).toEqual(toJointInputs([0.123, 0, 0.4, 0.6]));
  expect(playback.inputsAt(playback.steps - 1)).toEqual(toJointInputs([0.568, 0.8, 0, 1]));
  expect(playback.inputsAt(-1)).toBeUndefined();
  expect(playback.inputsAt(playback.steps)).toBeUndefined();
});

test("Sim が進まない間は刻みを数えず、描画の余りも持ち越さない", () => {
  const stepS = 1 / 32;
  const clock = new PlaybackClock(new RecordPlayback(record, stepS), stepS);
  const sim = { advance: vi.fn<(inputs: JointInputs, dtSec: number) => number>(() => 0) };
  const inputs = { ...NEUTRAL_INPUTS };
  expect(clock.advance(sim, inputs, stepS * 3)).toBe(0);
  expect(sim.advance).toHaveBeenCalledTimes(1);
  // カウントダウン中は、記録の最初の入力を手と札に見せない
  expect(inputs).toEqual(NEUTRAL_INPUTS);
  expect(clock.exhausted).toBe(false);
  sim.advance.mockReturnValue(1);
  expect(clock.advance(sim, inputs, stepS / 2)).toBe(0);
  expect(clock.advance(sim, inputs, stepS / 2)).toBe(1);
  expect(inputs).toEqual(toJointInputs([0.123, 0, 0.4, 0.6]));
});

test("記録が尽きても、最後の入力で進める", () => {
  const stepS = 1 / 32;
  const playback = new RecordPlayback(record, stepS);
  const clock = new PlaybackClock(playback, stepS);
  const seen: JointInputs[] = [];
  const sim = {
    advance(inputs: JointInputs, dtSec: number) {
      expect(dtSec).toBe(stepS);
      seen.push({ ...inputs });
      return 1;
    },
  };
  const inputs = { ...NEUTRAL_INPUTS };
  expect(clock.exhausted).toBe(false);
  expect(clock.advance(sim, inputs, stepS * playback.steps)).toBe(playback.steps);
  expect(clock.exhausted).toBe(true);
  expect(clock.advance(sim, inputs, stepS * 2)).toBe(2);
  const last = toJointInputs([0.568, 0.8, 0, 1]);
  expect(seen.slice(-3)).toEqual([last, last, last]);
  expect(inputs).toEqual(last);
});
