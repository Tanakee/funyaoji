import { describe, expect, test } from "vite-plus/test";
import { INITIAL_POSES } from "./body.ts";
import { HURDLE, OBSTACLE_COURSE, STAIR } from "./course.ts";
import { footShadow, parseFootShadow, surfaceHeightAt } from "./foot-shadow.ts";

const standing = { ...INITIAL_POSES.rightShin, x: 1 };

test.each([
  ["", "a"],
  ["?shadow=b", "b"],
  ["?shadow=c", "c"],
  ["?debug&shadow=off", "off"],
  ["?shadow=unknown", "a"],
] as const)("足元の影の指定 %j を %s として読む", (query, expected) => {
  expect(parseFootShadow(query)).toBe(expected);
});

describe("足元の影", () => {
  test("立っている足の影は、当たり判定のかかとからつま先まで届く", () => {
    const shadow = footShadow(standing, [], [], "a");
    expect(shadow?.x0).toBeCloseTo(1 - 0.32, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.12, 6);
    expect(shadow?.surfaceY).toBe(0);
    expect(shadow?.strength).toBeCloseTo(1, 6);
    expect(shadow?.scale).toBeCloseTo(1, 6);
  });

  test("すねが回ると、影の幅も足の箱の傾きに合わせて変わる", () => {
    const shadow = footShadow({ ...standing, rot: Math.PI / 2 }, [], [], "a");
    expect(shadow?.x0).toBeCloseTo(1 + 0.194, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.274, 6);
  });

  test("足を上げると a は薄く小さくなり、b は幅を保ったまま薄くなる", () => {
    const lifted = { ...standing, y: standing.y + 0.1 };
    const a = footShadow(lifted, [], [], "a");
    const b = footShadow(lifted, [], [], "b");
    expect(a?.strength).toBeCloseTo(1 - 0.1 / 0.35);
    expect(a?.scale).toBeCloseTo(0.55 + 0.45 * (1 - 0.1 / 0.35));
    expect(b?.strength).toBe(a?.strength);
    expect(b?.scale).toBe(1);
    expect(footShadow({ ...standing, y: standing.y + 0.4 }, [], [], "a")).toBeUndefined();
  });

  test("c は接地の近くで見え、off は接地中も見えない", () => {
    expect(footShadow({ ...standing, y: standing.y + 0.1 }, [], [], "c")).toBeUndefined();
    const near = footShadow({ ...standing, y: standing.y + 0.02 }, [], [], "c");
    expect(near?.strength).toBeCloseTo(0.75);
    expect(near?.scale).toBe(1);
    expect(footShadow(standing, [], [], "off")).toBeUndefined();
  });

  test("階段のいちばん上に立つと、影も一番上の面に出る", () => {
    const topY = STAIR.rise * (STAIR.count + 1);
    const topX = STAIR.from + STAIR.count * STAIR.tread + STAIR.topWidth / 2;
    const shadow = footShadow(
      { ...standing, x: topX, y: standing.y + topY },
      OBSTACLE_COURSE,
      [],
      "a",
    );
    expect(shadow?.surfaceY).toBeCloseTo(0.24, 6);
    expect(shadow?.strength).toBeCloseTo(1, 6);
    expect(surfaceHeightAt(OBSTACLE_COURSE, [], topX, topY - 0.02)).toBe(0);
  });

  test("倒れたハードルの上面には影が出るが、立ったハードルは地面の高さを変えない", () => {
    const block = { kind: "hurdle", x: 1, ...HURDLE } as const;
    const standingHurdle = { x: 1.025, y: 0, rot: 0, knocked: false };
    const knockedHurdle = { ...standingHurdle, y: 0.03, rot: -Math.PI / 2, knocked: true };
    expect(surfaceHeightAt([block], [{ block, pose: standingHurdle }], 1.025, 0.3)).toBe(0);
    const shadow = footShadow(
      { ...standing, x: 1.02, y: standing.y + 0.06 },
      [block],
      [{ block, pose: knockedHurdle }],
      "a",
    );
    expect(shadow?.surfaceY).toBeCloseTo(0.06, 6);
    expect(shadow?.strength).toBeCloseTo(1, 6);
  });
});
