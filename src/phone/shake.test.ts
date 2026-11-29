import { describe, expect, it } from "vite-plus/test";
import {
  SHAKE_MIN_GAP_MS,
  SHAKE_SETTLE_MS,
  SHAKE_THRESHOLD,
  SHAKE_WINDOW_MS,
  ShakeDetector,
  shakeAcceleration,
} from "./shake.ts";

const HIGH = SHAKE_THRESHOLD + 5;
const LOW = SHAKE_THRESHOLD * 0.3;
const T0 = SHAKE_SETTLE_MS;

describe("振ったかの見分け", () => {
  it("重力を除いた加速度を使い、読めなければ重力込みから重力を引く", () => {
    expect(shakeAcceleration({ x: 3, y: 4, z: 0 }, { x: 0, y: 0, z: 30 })).toBe(5);
    expect(shakeAcceleration({ x: null, y: null, z: null }, { x: 0, y: 0, z: 30 })).toBeCloseTo(
      30 - 9.81,
    );
    expect(shakeAcceleration(null, null)).toBeUndefined();
  });

  it("山が2つ続いたら振ったとみなす", () => {
    const d = new ShakeDetector();
    expect(d.feed(HIGH, T0)).toBe(false);
    expect(d.feed(LOW, T0 + 50)).toBe(false);
    expect(d.feed(HIGH, T0 + 150)).toBe(true);
  });

  it("机に置いた・ぶつけたときの、山1つでは投げない", () => {
    const d = new ShakeDetector();
    expect(d.feed(HIGH, T0)).toBe(false);
    expect(d.feed(LOW, T0 + 30)).toBe(false);
    for (let t = T0 + 50; t < T0 + 2000; t += 16) expect(d.feed(LOW, t)).toBe(false);
  });

  it("半分まで下がらないうちの揺れは、同じ山と数える", () => {
    const d = new ShakeDetector();
    expect(d.feed(HIGH, T0)).toBe(false);
    expect(d.feed(SHAKE_THRESHOLD * 0.7, T0 + 100)).toBe(false);
    expect(d.feed(HIGH, T0 + 200)).toBe(false);
  });

  it("跳ね返りのような、すぐ続く山は2つ目と数えない", () => {
    const d = new ShakeDetector();
    expect(d.feed(HIGH, T0)).toBe(false);
    expect(d.feed(LOW, T0 + 16)).toBe(false);
    expect(d.feed(HIGH, T0 + SHAKE_MIN_GAP_MS - 10)).toBe(false);
  });

  it("2つの山が離れすぎていたら、2つ目を新しい1つ目にする", () => {
    const d = new ShakeDetector();
    expect(d.feed(HIGH, T0)).toBe(false);
    expect(d.feed(LOW, T0 + 50)).toBe(false);
    const later = T0 + SHAKE_WINDOW_MS + 100;
    expect(d.feed(HIGH, later)).toBe(false);
    expect(d.feed(LOW, later + 50)).toBe(false);
    expect(d.feed(HIGH, later + 150)).toBe(true);
  });

  it("聞き始めてすぐの値は使わない", () => {
    const d = new ShakeDetector(1000);
    expect(d.feed(HIGH, 1000)).toBe(false);
    expect(d.feed(LOW, 1050)).toBe(false);
    expect(d.feed(HIGH, 1150)).toBe(false);
    expect(d.feed(undefined, 1000 + T0)).toBe(false);
  });
});
