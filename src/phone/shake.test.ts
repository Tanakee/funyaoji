import { describe, expect, it } from "vite-plus/test";
import {
  LinearAcceleration,
  SHAKE_MIN_GAP_MS,
  SHAKE_SETTLE_MS,
  SHAKE_THRESHOLD,
  SHAKE_WINDOW_MS,
  ShakeDetector,
  type Vec3,
} from "./shake.ts";

const T0 = SHAKE_SETTLE_MS;
const strong = SHAKE_THRESHOLD + 5;
const forward: Vec3 = { x: 0, y: strong, z: 0 };
const back: Vec3 = { x: 0, y: -strong, z: 0 };
const weak: Vec3 = { x: 0, y: 2, z: 0 };

/** 60回/秒で、t0 から順に入れる。true になった時刻を返す */
function feedAll(d: ShakeDetector, t0: number, samples: Vec3[]): number[] {
  const hits: number[] = [];
  samples.forEach((a, i) => {
    const t = t0 + i * 16;
    if (d.feed(a, t)) hits.push(t);
  });
  return hits;
}

describe("振ったかの見分け", () => {
  it("行きと戻りの強い加速度が続いたら、1回振ったとみなす", () => {
    const d = new ShakeDetector();
    // 間で弱くならずに、そのまま逆を向いても数える
    const hits = feedAll(d, T0, [forward, forward, forward, forward, forward, back, back, back]);
    expect(hits).toHaveLength(1);
  });

  it("振り続けると、往復ごとに数える", () => {
    const d = new ShakeDetector();
    const stroke = (a: Vec3) => [a, a, a, a, a, a];
    const hits = feedAll(d, T0, [
      ...stroke(forward),
      ...stroke(back),
      ...stroke(forward),
      ...stroke(back),
    ]);
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });

  it("机に置いた・ぶつけたときの、1つの向きだけの強い加速度では投げない", () => {
    const d = new ShakeDetector();
    expect(feedAll(d, T0, [forward, forward, weak, weak, weak, weak, weak, weak])).toEqual([]);
  });

  it("すぐに逆を向く跳ね返りは、戻りと数えない", () => {
    const d = new ShakeDetector();
    expect(d.feed(forward, T0)).toBe(false);
    expect(d.feed(back, T0 + SHAKE_MIN_GAP_MS - 20)).toBe(false);
    expect(d.feed(weak, T0 + 200)).toBe(false);
  });

  it("行きから時間がたちすぎた戻りは、新しい行きにする", () => {
    const d = new ShakeDetector();
    expect(d.feed(forward, T0)).toBe(false);
    expect(d.feed(back, T0 + SHAKE_WINDOW_MS + 100)).toBe(false);
    expect(d.feed(forward, T0 + SHAKE_WINDOW_MS + 250)).toBe(true);
  });

  it("聞き始めてすぐの値と、弱い値は使わない", () => {
    const d = new ShakeDetector(1000);
    expect(d.feed(forward, 1000)).toBe(false);
    expect(d.feed(back, 1100)).toBe(false);
    expect(d.feed(undefined, 1000 + T0)).toBe(false);
    expect(d.feed(weak, 1000 + T0 + 50)).toBe(false);
  });
});

describe("重力を除いた加速度", () => {
  it("acceleration が読めればそのまま使う", () => {
    const linear = new LinearAcceleration();
    expect(linear.read({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 9.8 })).toEqual({ x: 1, y: 2, z: 3 });
    expect(linear.source).toBe("plain");
  });

  it("読めなければ、重力込みの値から、なめらかにした重力を引く", () => {
    const linear = new LinearAcceleration();
    const none = { x: null, y: null, z: null };
    // 止まっていれば 0 に近い
    expect(linear.read(none, { x: 0, y: 9.8, z: 0 })).toEqual({ x: 0, y: 0, z: 0 });
    expect(linear.source).toBe("estimated");
    // 急に振ると、その分が出る
    const a = linear.read(none, { x: 0, y: 9.8 + 20, z: 0 });
    expect(a!.y).toBeGreaterThan(15);
    expect(linear.read(null, null)).toBeUndefined();
  });
});
