import { describe, expect, test } from "vite-plus/test";
import { OBSTACLE_COURSE, STAIR, stepOutline } from "./course.ts";
import { matOutline, matStacks } from "./course-view.ts";

/** x（m）を通る縦線と断面が交わる、いちばん高い所 */
function topAt(outline: readonly (readonly [number, number])[], x: number): number {
  let top = -Infinity;
  for (const [i, [ax, ay]] of outline.entries()) {
    const [bx, by] = outline[(i + 1) % outline.length]!;
    if (x < Math.min(ax, bx) - 1e-9 || x > Math.max(ax, bx) + 1e-9) continue;
    if (ax === bx) {
      top = Math.max(top, ay, by);
    } else {
      const t = Math.max(0, Math.min(1, (x - ax) / (bx - ax)));
      top = Math.max(top, ay + (by - ay) * t);
    }
  }
  return top;
}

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

  test("マットのいちばん上の面は、角を落とした所も当たり判定の段の高さと同じ", () => {
    const colliders = steps.map((step) => stepOutline(OBSTACLE_COURSE, step));
    const drawings = mats.map((mat) =>
      matOutline(OBSTACLE_COURSE, mat).map(([x, y]) => [x / 100, y / 100] as const),
    );
    const from = Math.min(...steps.map((b) => b.x));
    const to = Math.max(...steps.map((b) => b.x + b.width));
    const samples = Math.ceil((to - from) / 0.005);
    for (let i = 0; i <= samples; i++) {
      const x = from + ((to - from) * i) / samples;
      const colliderTop = Math.max(...colliders.map((outline) => topAt(outline, x)));
      const drawingTop = Math.max(...drawings.map((outline) => topAt(outline, x)));
      expect(Math.abs(drawingTop - colliderTop), `x = ${x} m`).toBeLessThanOrEqual(1e-6);
    }
  });
});
