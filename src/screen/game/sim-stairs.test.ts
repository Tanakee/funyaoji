import { beforeAll, expect, test } from "vite-plus/test";
import { DEMO_GAIT, gaitInputs } from "./ai/gait.ts";
import { ACTION_HZ, quantize, toJointInputs } from "./ai/observe.ts";
import { OBSTACLE_COURSE, STATION_COURSE } from "./course.ts";
import { Sim, initPhysics } from "./sim.ts";

/** 関節ごとにタイミングと振れ幅をずらし、ふらつきを足したお手本の歩き方。ep で毎回同じ列になる */
function teamInputs(ep: number, seconds: number): number[][] {
  let a = (5000 + ep) >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const phase = [0, 0, 0, 0].map(() => (rnd() - 0.5) * 0.9);
  const gain = [0, 0, 0, 0].map(() => 0.8 + rnd() * 0.4);
  const tempo = 0.85 + rnd() * 0.3;
  let wobble = [0, 0, 0, 0];
  const inputs: number[][] = [];
  for (let k = 0; k < Math.round(seconds * ACTION_HZ); k++) {
    const t = (k / ACTION_HZ) * tempo;
    wobble = wobble.map((w) => w * 0.95 + (rnd() - 0.5) * 0.04);
    inputs.push(
      [0, 1, 2, 3].map((j) => {
        const base = gaitInputs(DEMO_GAIT, t + (phase[j]! / (2 * Math.PI)) * DEMO_GAIT.T)[j]!;
        const center = j < 2 ? DEMO_GAIT.h0 : 0;
        return quantize(center + (base - center) * gain[j]! + wobble[j]!);
      }),
    );
  }
  return inputs;
}

beforeAll(initPhysics);

// 斜めに落とした角の上で、胴の角が斜面から 2cm より離れていても、落とす前の箱の上の面に近いだけで
// 転倒にしていた。ep と時刻は、そのとき転倒になった走り（4人で息を合わせようとする入力）
test.each([
  ["障害物競走", OBSTACLE_COURSE, 89, 8.1667],
  ["駆け込み乗車", STATION_COURSE, 167, 18.1],
] as const)(
  "%s：斜めに落とした角の上は、斜面の高さから測って転倒を決める",
  (_, course, ep, seconds) => {
    const sim = new Sim({ course });
    sim.start();
    for (const values of teamInputs(ep, seconds)) sim.advance(toJointInputs(values), 1 / ACTION_HZ);
    expect(sim.state().status).toBe("running");
    sim.free();
  },
);
