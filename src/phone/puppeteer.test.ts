import { describe, expect, it } from "vite-plus/test";
import { parsePhoneLayout } from "./Playing.tsx";
import {
  FINGER_X,
  Y0,
  Y90,
  fingerY,
  legGeometry,
  nextHandPose,
  threadTransform,
  tiltFraction,
} from "./puppeteer.ts";

describe("parsePhoneLayout", () => {
  it("phone=a のときは既存の図を選ぶ", () => {
    expect(parsePhoneLayout("?room=K7Q2&phone=a")).toBe("a");
  });

  it.each(["", "?phone", "?phone=A", "?phone=b", "?phone=other"])(
    "%j のときは操り手の図を選ぶ",
    (search) => {
      expect(parsePhoneLayout(search)).toBe("b");
    },
  );
});

describe("操り手の図", () => {
  it("指先は水平で0度、直立で90度の目盛りに合う", () => {
    expect(fingerY(tiltFraction(undefined))).toBe(Y0);
    expect(fingerY(tiltFraction(0))).toBe(Y0);
    expect(fingerY(tiltFraction(90))).toBe(Y90);
  });

  it("入力は0〜90度の範囲に収める", () => {
    expect(tiltFraction(-10)).toBe(0);
    expect(tiltFraction(100)).toBe(1);
  });

  it("股関節では傾きを増やすと、ももの糸の付け所が上がる", () => {
    expect(legGeometry("leftHip", 1).attach.y).toBeLessThan(legGeometry("leftHip", 0.5).attach.y);
  });

  it("左右のひざで脚の形と糸の付け所をそろえる", () => {
    expect(legGeometry("rightKnee", 1)).toEqual(legGeometry("leftKnee", 1));
    expect(legGeometry("leftKnee", 1).attach).not.toEqual(legGeometry("leftKnee", 0).attach);
  });

  it("糸の箱の高さを渡すと、そのぶん伸ばす倍率を下げ、同じ長さにする", () => {
    const attach = { x: FINGER_X, y: 345 + 200 };
    expect(threadTransform(345, attach)).toMatch(/scaleY\(200\)$/);
    expect(threadTransform(345, attach, 100)).toMatch(/scaleY\(2\)$/);
  });

  it("切り替えの境目付近では直前の手の形を保つ", () => {
    expect(nextHandPose("idle", 0.55)).toBe("idle");
    expect(nextHandPose("idle", 0.56)).toBe("pull");
    expect(nextHandPose("pull", 0.45)).toBe("pull");
    expect(nextHandPose("pull", 0.44)).toBe("idle");
  });
});
