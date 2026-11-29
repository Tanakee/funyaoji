import { describe, expect, test } from "vite-plus/test";
import { OBSTACLE_COURSE, STAIR, floorHeightAt } from "./course.ts";
import { matStacks } from "./course-view.ts";

describe("障害物の絵", () => {
  const steps = OBSTACLE_COURSE.filter((b) => b.kind === "step");
  const mats = matStacks(OBSTACLE_COURSE);

  test("階段は、1枚が1段の高さのマットを、下から段の数＋1の層に重ねる", () => {
    for (const mat of mats) expect((mat.y1 - mat.y0) / 100).toBeCloseTo(STAIR.rise);
    const layers = Array.from({ length: STAIR.count + 1 }, (_, i) => i + 1);
    const perLayer = layers.map(
      (k) => mats.filter((m) => Math.round(m.y1 / 100 / STAIR.rise) === k).length,
    );
    expect(perLayer).toEqual([4, 3, 2, 1]);
  });

  test("マットのいちばん上の面は、どこでも当たり判定の段の高さと同じ", () => {
    const from = Math.min(...steps.map((b) => b.x));
    const to = Math.max(...steps.map((b) => b.x + b.width));
    for (let x = from + 0.01; x < to; x += 0.05) {
      const top = Math.max(
        ...mats.filter((m) => x * 100 > m.x0 && x * 100 < m.x1).map((m) => m.y1),
      );
      expect(top / 100).toBeCloseTo(floorHeightAt(steps, x));
    }
  });
});
