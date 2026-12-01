import { beforeAll, expect, test } from "vite-plus/test";
import { SOLO_INPUT_HZ } from "../../shared/api.ts";
import { JOINTS } from "../../shared/messages.ts";
import { NEUTRAL_INPUTS, STEP_S } from "./body.ts";
import { demoGait } from "./demo.ts";
import { InputLogRecorder } from "./input-log.ts";
import { initPhysics, Sim } from "./sim.ts";

beforeAll(initPhysics);

test("進まなかった呼び出しと同じ入力は省き、変わった値を丸めずに記録する", () => {
  const recorder = new InputLogRecorder();
  const inputs = {
    ...NEUTRAL_INPUTS,
    rightHip: 0.123456789,
    leftHip: 0.25,
    rightKnee: 0.5,
    leftKnee: 1,
  };
  recorder.record(0, inputs);
  expect(recorder.log()).toBeUndefined();
  recorder.record(3, inputs);
  recorder.record(2, inputs);
  recorder.record(0, { ...inputs, rightHip: 1 });
  recorder.record(4, { ...inputs, leftHip: 0.75 });
  expect(recorder.log()).toEqual({
    hz: SOLO_INPUT_HZ,
    joints: JOINTS,
    steps: [
      [0, 0.123456789, 0.25, 0.5, 1],
      [5, 0.123456789, 0.75, 0.5, 1],
    ],
  });
  expect(STEP_S).toBe(1 / SOLO_INPUT_HZ);
});

test("記録を Sim で再生すると同じタイムでゴールする", () => {
  const sim = new Sim();
  const replay = new Sim();
  const recorder = new InputLogRecorder();
  let advanced = 0;
  try {
    sim.start();
    for (let t = 0; t < 60 && sim.state().status === "running"; t += 1 / 60) {
      const inputs = demoGait(t);
      const steps = sim.advance(inputs, 1 / 60);
      recorder.record(steps, inputs);
      advanced += steps;
    }
    expect(sim.state().result).toMatchObject({ outcome: "goal" });
    const { steps } = recorder.log()!;
    replay.start();
    for (const [i, [start, rightHip, leftHip, rightKnee, leftKnee]] of steps.entries()) {
      const end = steps[i + 1]?.[0] ?? advanced;
      for (let step = start; step < end; step++) {
        replay.advance({ rightHip, leftHip, rightKnee, leftKnee }, STEP_S);
      }
    }
    expect(replay.state().result).toEqual(sim.state().result);
  } finally {
    sim.free();
    replay.free();
  }
});
