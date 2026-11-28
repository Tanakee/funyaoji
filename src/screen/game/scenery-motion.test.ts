import { expect, test } from "vite-plus/test";
import { PART_SHAPES } from "./body.ts";
import {
  CrowdReaction,
  crowdPose,
  flagAngle,
  FootfallDetector,
  footBottom,
  MOTION_LEVELS,
  parseBackdropMotion,
  Wind,
} from "./scenery-motion.ts";
import type { Seats, SeatState } from "./types.ts";

test.each([
  ["", "low"],
  ["?debug", "low"],
  ["?bgmotion=unknown", "low"],
  ["?bgmotion=low", "low"],
  ["?bgmotion=off", "off"],
  ["?bgmotion=high", "high"],
] as const)("背景の動きの指定 %j を %s として読む", (query, expected) => {
  expect(parseBackdropMotion(query)).toBe(expected);
});

function seats(state: SeatState): Seats {
  const empty = {
    state: { kind: "empty" } as const,
    showName: false,
    ready: false,
    moveName: false,
  };
  return { leftHip: { ...empty, state }, rightHip: empty, leftKnee: empty, rightKnee: empty };
}

test("空席が埋まると0.7秒拍手し、つなぎ直しでは拍手しない", () => {
  const crowd = new CrowdReaction();
  crowd.setSeats(seats({ kind: "empty" }), 0);
  expect(crowd.sample(0).state).toBe("idle");
  crowd.setSeats(seats({ kind: "joined", active: true }), 200);
  expect(crowd.sample(899).state).toBe("clap");
  expect(crowd.sample(900).state).toBe("idle");
  crowd.setSeats(seats({ kind: "reserved", remainingSec: 4 }), 1000);
  crowd.setSeats(seats({ kind: "joined", active: true }), 1100);
  expect(crowd.sample(1100).state).toBe("idle");
});

test("ゴールは拍手を上書きし、3.5秒で終わる。結果が続いても繰り返さない", () => {
  const crowd = new CrowdReaction();
  crowd.setSeats(seats({ kind: "joined", active: true }), 200);
  crowd.update("goal", 300);
  crowd.setSeats(seats({ kind: "empty" }), 400);
  crowd.setSeats(seats({ kind: "joined", active: true }), 500);
  expect(crowd.sample(500).state).toBe("cheer");
  expect(crowd.sample(3500).fade).toBeCloseTo(0.5);
  crowd.update("goal", 3800);
  expect(crowd.sample(3800).state).toBe("idle");
});

test("転倒の反応は3秒で終わり、やり直すとすぐ消える", () => {
  const crowd = new CrowdReaction();
  crowd.update("fell", 100);
  expect(crowd.sample(3099).state).toBe("dismay");
  expect(crowd.sample(3100).state).toBe("idle");
  crowd.update(undefined, 4000);
  crowd.update("fell", 4500);
  expect(crowd.sample(4600).state).toBe("dismay");
  crowd.update(undefined, 4600);
  expect(crowd.sample(4600).state).toBe("idle");
});

test("拍手には組ごとの時間差があり、off でも観客の表情の状態は残る", () => {
  const crowd = new CrowdReaction();
  crowd.setSeats(seats({ kind: "joined", active: true }), 0);
  const clap = crowd.sample(40);
  expect(crowdPose(clap, 0, MOTION_LEVELS.low.crowd).y).toBeLessThan(0);
  expect(crowdPose(clap, 1, MOTION_LEVELS.low.crowd).y).toBeCloseTo(0);
  crowd.update("fell", 100);
  const reaction = crowd.sample(200);
  const { y, skew } = crowdPose(reaction, 0, MOTION_LEVELS.off.crowd);
  expect(reaction.state).toBe("dismay");
  expect(y).toBeCloseTo(0);
  expect(skew).toBeCloseTo(0);
});

test("突風は0.5秒で強まり、0.6秒続き、1.4秒かけて弱まる", () => {
  const draws = [0, 0.8];
  const wind = new Wind(() => draws.shift() ?? 0);
  wind.advance(5.25);
  expect(wind.gustAt(4.99)).toBe(0);
  expect(wind.gustAt(5.25)).toBeCloseTo(0.5);
  expect(wind.gustAt(5.5)).toBeCloseTo(1);
  expect(wind.gustAt(6.1)).toBeCloseTo(1);
  expect(wind.gustAt(6.8)).toBeCloseTo(0.5);
  expect(wind.gustAt(7.5)).toBeCloseTo(0);
  wind.advance(14.5);
  expect(wind.gustAt(14.5)).toBeCloseTo(1);
});

test("突風は右の旗に遅れて届き、off で旗は垂れる", () => {
  const wind = new Wind(() => 0);
  wind.advance(5.5);
  const gustOnly = { base: 0, gustAmp: 0.3, flutter: 0 };
  expect(flagAngle(5.5, 0, 1, gustOnly, wind)).toBeCloseTo(0.3);
  expect(flagAngle(5.5, 450, 1, gustOnly, wind)).toBeCloseTo(0);
  expect(flagAngle(5.5, 0, 1, MOTION_LEVELS.off.wind, wind)).toBeCloseTo(0);
  expect(flagAngle(5.5, 0, 1, MOTION_LEVELS.low.wind, wind)).not.toBe(
    flagAngle(5.5, 0, 2, MOTION_LEVELS.low.wind, wind),
  );
});

test("幅の広い画面では、次の突風が始まったあとも前の突風が右端に届く", () => {
  const wind = new Wind(() => 0);
  wind.advance(10.5, 5.5);
  const gustOnly = { base: 0, gustAmp: 0.3, flutter: 0 };
  expect(flagAngle(10.5, 0, 0, gustOnly, wind)).toBeCloseTo(0.3);
  expect(flagAngle(10.5, 3600, 1, gustOnly, wind)).toBeCloseTo((0.3 * (2.5 - 1.5)) / 1.4);
});

test("すねの回転を反映して、足の箱のいちばん低い角を求める", () => {
  const foot = PART_SHAPES.rightShin.find((s) => s.tag === "foot");
  if (foot?.kind !== "box") throw new Error("足の箱がありません");
  const { xM, yM } = footBottom({ x: 2, y: 1, rot: Math.PI / 6 }, foot);
  expect(xM).toBeCloseTo(2 + ((foot.ox - foot.hw) * Math.sqrt(3)) / 2 - (foot.oy - foot.hh) / 2);
  expect(yM).toBeCloseTo(1 + (foot.ox - foot.hw) / 2 + ((foot.oy - foot.hh) * Math.sqrt(3)) / 2);
});

test("立っている間は接地を返さず、足を上げてから下ろしたときに一度だけ返す", () => {
  const footfall = new FootfallDetector();
  expect(footfall.update(0, 0.02, 0.1)).toBeUndefined();
  expect(footfall.update(0, 0.06, 0.1)).toBeUndefined();
  expect(footfall.update(0, 0, 0.1)).toBeUndefined();
  expect(footfall.update(0, 0.09, 0.1)).toBeUndefined();
  expect(footfall.update(0, 0.03, 0.1)).toBeUndefined();
  expect(footfall.update(1, 0.02, 0.02)).toEqual({ xM: 1, strength: 0.75 });
  expect(footfall.update(1, 0.01, 0.1)).toBeUndefined();
});

test("同じ足の接地は0.2秒あけ、別の足はその間も接地できる", () => {
  const left = new FootfallDetector();
  const right = new FootfallDetector();
  left.update(1, 0.1, 0.1);
  right.update(2, 0.1, 0.1);
  expect(left.update(1, 0.01, 0.01)).toEqual({ xM: 1, strength: 1.2 });
  left.update(1, 0.1, 0.05);
  expect(left.update(1, 0.01, 0.05)).toBeUndefined();
  expect(right.update(2, 0.01, 0.01)).toEqual({ xM: 2, strength: 1.2 });
  left.update(1, 0.1, 0.1);
  expect(left.update(1, 0.01, 0.1)).toEqual({ xM: 1, strength: 0.95 });
});
