import { describe, expect, it } from "vite-plus/test";
import { SHAKE_THRESHOLD, ShakeDetector, shakeAcceleration } from "./shake.ts";

describe("振ったかの見分け", () => {
  it("重力を除いた加速度を使い、読めなければ重力込みから重力を引く", () => {
    expect(shakeAcceleration({ x: 3, y: 4, z: 0 }, { x: 0, y: 0, z: 30 })).toBe(5);
    expect(shakeAcceleration({ x: null, y: null, z: null }, { x: 0, y: 0, z: 30 })).toBeCloseTo(
      30 - 9.81,
    );
    expect(shakeAcceleration(null, null)).toBeUndefined();
  });

  it("閾値を超えたら1回と数え、半分まで下がるまでは次を数えない", () => {
    const detector = new ShakeDetector();
    expect(detector.feed(5)).toBe(false);
    expect(detector.feed(SHAKE_THRESHOLD)).toBe(true);
    expect(detector.feed(SHAKE_THRESHOLD + 5)).toBe(false);
    expect(detector.feed(SHAKE_THRESHOLD * 0.7)).toBe(false);
    expect(detector.feed(SHAKE_THRESHOLD)).toBe(false);
    expect(detector.feed(SHAKE_THRESHOLD * 0.4)).toBe(false);
    expect(detector.feed(SHAKE_THRESHOLD)).toBe(true);
    expect(detector.feed(undefined)).toBe(false);
  });
});
