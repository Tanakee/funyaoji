import { describe, expect, it } from "vite-plus/test";
import { figureBounds, figureHands, figurePose, stringPoint } from "./pose.ts";

describe("おじさんのポーズ", () => {
  it("立つと左右のかかとの糸が地面の近くに来る", () => {
    const standing = figurePose("standing");
    expect(Math.abs(stringPoint(standing, "leftKnee").y)).toBeLessThan(0.05);
    expect(Math.abs(stringPoint(standing, "rightKnee").y)).toBeLessThan(0.05);
  });

  it("座り込むと絵の下端が地面に着く", () => {
    expect(figureBounds(figurePose("sitting")).bottom).toBeCloseTo(0);
  });

  it("4つの手の糸をつまむ点はそれぞれ脚の付け所より上にある", () => {
    const hanging = figurePose("hanging");
    const hands = figureHands(hanging);
    expect(hands.map(({ joint }) => joint)).toEqual([
      "leftKnee",
      "leftHip",
      "rightKnee",
      "rightHip",
    ]);
    for (const { joint, pinch } of hands) {
      expect(pinch.y).toBeGreaterThan(stringPoint(hanging, joint).y);
    }
  });
});
