import { describe, expect, test, vi } from "vite-plus/test";
import { INITIAL_POSES } from "./body.ts";
import { HURDLE, OBSTACLE_COURSE, STAIR, STATION_COURSE } from "./course.ts";
import { createFootShadows } from "./foot-shadow-view.ts";
import { footShadow, parseFootShadow, surfaceHeightAt } from "./foot-shadow.ts";

const REACH = 0.9;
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
  test("a は接地時に足の厚みの 0.9 倍だけ右に伸びる", () => {
    const shadow = footShadow(standing, [], [], "a", REACH);
    expect(shadow?.x0).toBeCloseTo(1 - 0.32, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.12 + 0.9 * 0.08, 6);
    expect(shadow?.surfaceY).toBe(0);
    expect(shadow?.strength).toBeCloseTo(1, 6);
    expect(shadow?.scale).toBeCloseTo(1, 6);
  });

  test("すねが回ると、影の幅も足の箱の傾きに合わせて変わる", () => {
    const shadow = footShadow({ ...standing, rot: Math.PI / 2 }, [], [], "b", REACH);
    expect(shadow?.x0).toBeCloseTo(1 + 0.194, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.274, 6);
  });

  test("足を上げると a は足裏の高さの 0.9 倍だけ右にずれる", () => {
    const height = 0.1;
    const shadow = footShadow({ ...standing, y: standing.y + height }, [], [], "a", REACH);
    expect(shadow?.x0).toBeCloseTo(1 - 0.32 + 0.9 * height, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.12 + 0.9 * (0.08 + height), 6);
  });

  test.each(["b", "c"] as const)("%s の横の範囲は足を上げても当たり判定にそろう", (style) => {
    const shadow = footShadow({ ...standing, y: standing.y + 0.1 }, [], [], style, REACH);
    expect(shadow?.x0).toBeCloseTo(1 - 0.32, 6);
    expect(shadow?.x1).toBeCloseTo(1 + 0.12, 6);
  });

  test.each(["a", "b", "c"] as const)("%s は足を上げると薄く小さくなり、35cm で消える", (style) => {
    const strength = 1 - 0.1 / 0.35;
    const shadow = footShadow({ ...standing, y: standing.y + 0.1 }, [], [], style, REACH);
    expect(shadow?.strength).toBeCloseTo(strength, 6);
    expect(shadow?.scale).toBeCloseTo(0.55 + 0.45 * strength, 6);
    expect(footShadow({ ...standing, y: standing.y + 0.35 }, [], [], style, REACH)).toBeUndefined();
  });

  test("off は接地中も影を出さない", () => {
    expect(footShadow(standing, [], [], "off", REACH)).toBeUndefined();
  });

  test.each(["a", "b"] as const)("%s の網点は段の上でも障害物と同じ格子に並ぶ", (style) => {
    const shadows = createFootShadows(style);
    const { graphics } = shadows;
    const circle = vi.spyOn(graphics, "circle");
    const fill = vi.spyOn(graphics, "fill");
    const surfaceY = STAIR.rise;
    const height = 0.1;
    const step = { kind: "step", x: 0, width: 2, height: surfaceY } as const;
    shadows.update(
      {
        ...INITIAL_POSES,
        rightShin: { ...standing, y: standing.y + surfaceY + height },
        leftShin: { ...standing, y: standing.y + 1 },
      },
      [step],
      undefined,
    );

    expect(circle.mock.calls.length).toBeGreaterThan(0);
    for (const [x, y, radius] of circle.mock.calls) {
      const row = y / 2.75;
      expect(Number.isInteger(row)).toBe(true);
      const shift = row % 2 === 0 ? 0 : 2.75;
      expect(Number.isInteger((x - shift) / 5.5)).toBe(true);
      expect(radius).toBe(1.1);
    }
    expect(fill).toHaveBeenCalledWith(
      expect.objectContaining({ alpha: expect.closeTo(0.45 * (1 - height / 0.35), 6) }),
    );
  });

  test("c は以前の楕円の網点を描く", () => {
    const shadows = createFootShadows("c");
    const { graphics } = shadows;
    const circle = vi.spyOn(graphics, "circle");
    const fill = vi.spyOn(graphics, "fill");
    shadows.update(
      { ...INITIAL_POSES, rightShin: standing, leftShin: { ...standing, y: standing.y + 1 } },
      [],
      undefined,
    );

    const firstRow = circle.mock.calls.filter(([, y]) => y === -2.75);
    const center = firstRow.find(([x]) => x === 90.75 + 2.75 * 0.3);
    expect(center?.[2]).toBeCloseTo(1.4 * Math.sqrt(1 - (0.75 / 22) ** 2 - (2.25 / 5) ** 2), 6);
    expect(firstRow[0]?.[2]).toBeLessThan(center![2]);
    expect(fill).toHaveBeenCalledWith(expect.objectContaining({ alpha: 0.55 }));
  });

  test("階段のいちばん上に立つと、影も一番上の面に出る", () => {
    const topY = STAIR.rise * (STAIR.count + 1);
    const topX = STAIR.from + STAIR.count * STAIR.tread + STAIR.topWidth / 2;
    const shadow = footShadow(
      { ...standing, x: topX, y: standing.y + topY },
      OBSTACLE_COURSE,
      [],
      "a",
      REACH,
    );
    expect(shadow?.surfaceY).toBeCloseTo(0.24, 6);
    expect(shadow?.strength).toBeCloseTo(1, 6);
    expect(surfaceHeightAt(OBSTACLE_COURSE, [], topX, topY - 0.02)).toBe(0);
  });

  test("縁石の斜めに落とした角では、影は斜面の高さに出る", () => {
    const sill = STATION_COURSE[0]!;
    // 左の角（横 3cm・縦 3cm）の真ん中。斜面の高さは 4.5cm、落とす前の箱の上の面は 6cm
    const x = sill.x + 0.015;
    expect(surfaceHeightAt(STATION_COURSE, [], x, 0.046)).toBeCloseTo(0.045, 9);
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
      REACH,
    );
    expect(shadow?.surfaceY).toBeCloseTo(0.06, 6);
    expect(shadow?.strength).toBeCloseTo(1, 6);
  });
});
