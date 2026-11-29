import { describe, expect, test } from "vite-plus/test";
import {
  OBSTACLE_COURSE,
  STATION_COURSE,
  courseFor,
  floorHeightAt,
  landmarks,
  stepBevels,
  stepOutline,
  type Block,
} from "./course.ts";

describe("コース", () => {
  test("障害物モードと駅のモードにコースがあり、ノーマルとハードは平らな地面", () => {
    expect(courseFor("normal")).toEqual([]);
    expect(courseFor("hard")).toEqual([]);
    expect(courseFor("obstacle")).toBe(OBSTACLE_COURSE);
    expect(courseFor("station")).toBe(STATION_COURSE);
  });

  test("駅のコースは縁石と階段を固定の段差で置く", () => {
    const dimensions = [
      [2.4, 0.1, 0.06],
      [4.3, 0.5, 0.06],
      [4.8, 0.5, 0.12],
      [5.3, 0.5, 0.18],
      [5.8, 1.0, 0.24],
      [6.8, 0.5, 0.18],
      [7.3, 0.5, 0.12],
      [7.8, 0.5, 0.06],
      [9.0, 0.1, 0.06],
    ];
    expect(STATION_COURSE).toHaveLength(dimensions.length);
    for (const [i, block] of STATION_COURSE.entries()) {
      const [x, width, height] = dimensions[i]!;
      expect(block.kind).toBe("step");
      expect(block.x).toBeCloseTo(x);
      expect(block.width).toBeCloseTo(width);
      expect(block.height).toBeCloseTo(height);
    }
  });

  test("障害物はスタートとゴールの間にあり、重ならない", () => {
    const sorted = [...OBSTACLE_COURSE].sort((a, b) => a.x - b.x);
    expect(sorted[0]?.x).toBeGreaterThan(1);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1] as Block;
      expect((sorted[i] as Block).x).toBeGreaterThanOrEqual(prev.x + prev.width - 1e-9);
    }
    const last = sorted.at(-1) as Block;
    expect(last.x + last.width).toBeLessThan(10);
  });

  test("足元の面の高さは、真上の段のいちばん高い面。無い所は 0。動くハードルは入れない", () => {
    const course: Block[] = [
      { kind: "step", x: 1, width: 1, height: 0.1 },
      { kind: "step", x: 1.4, width: 0.3, height: 0.2 },
      { kind: "hurdle", x: 1.5, width: 0.1, height: 0.3 },
    ];
    expect(floorHeightAt(course, 0.5)).toBe(0);
    expect(floorHeightAt(course, 1.2)).toBe(0.1);
    expect(floorHeightAt(course, 1.55)).toBe(0.2);
    expect(floorHeightAt(course, 2.5)).toBe(0);
  });

  test("階段は上りの手前と下りの奥の角を、横 6cm・縦 4cm 落とす", () => {
    const steps = OBSTACLE_COURSE.filter((b) => b.kind === "step");
    const rising = [4.3, 4.8, 5.3, 5.8];
    const descending = [6.8, 7.3, 7.8, 8.3];
    for (const step of steps) {
      const { x, width, height } = step;
      const end = x + width;
      const left = rising.some((edge) => Math.abs(edge - x) < 1e-9);
      const right = descending.some((edge) => Math.abs(edge - end) < 1e-9);
      const expected: [number, number][] = [
        [x, 0],
        [end, 0],
      ];
      if (right) expected.push([end, height - 0.04]);
      expected.push([right ? end - 0.06 : end, height], [left ? x + 0.06 : x, height]);
      if (left) expected.push([x, height - 0.04]);
      expect(stepOutline(OBSTACLE_COURSE, step)).toEqual(
        expected.map(([x, y]) => [expect.closeTo(x, 9), expect.closeTo(y, 9)]),
      );
    }
    // 足元の面の高さは、落とした角では斜面の高さ（当たり判定と同じ形）
    expect(floorHeightAt(OBSTACLE_COURSE, 4.3)).toBeCloseTo(0.02, 9);
    expect(floorHeightAt(OBSTACLE_COURSE, 4.33)).toBeCloseTo(0.04, 9);
    expect(floorHeightAt(OBSTACLE_COURSE, 4.36)).toBeCloseTo(0.06, 9);
    expect(floorHeightAt(OBSTACLE_COURSE, 4.81)).toBeCloseTo(0.12 - 0.04 + 0.04 / 6, 9);
    expect(floorHeightAt(OBSTACLE_COURSE, 8.27)).toBeCloseTo(0.04, 9);
  });

  test("駅の縁石は、上の両角を横 3cm・縦 3cm 落とす", () => {
    for (const sill of [STATION_COURSE[0]!, STATION_COURSE.at(-1)!]) {
      const { x } = sill;
      expect(stepOutline(STATION_COURSE, sill)).toEqual([
        [x, 0],
        [expect.closeTo(x + 0.1, 9), 0],
        [expect.closeTo(x + 0.1, 9), 0.03],
        [expect.closeTo(x + 0.07, 9), 0.06],
        [expect.closeTo(x + 0.03, 9), 0.06],
        [x, 0.03],
      ]);
    }
  });

  test("角を落とす幅は段の幅の半分まで、深さはすぐ外側のいちばん高い段まで", () => {
    const step: Block = {
      kind: "step",
      x: 1,
      width: 0.08,
      height: 0.05,
      bevel: { run: 0.06, drop: 0.04 },
    };
    const course: Block[] = [
      step,
      { kind: "step", x: 0.5, width: 0.5, height: 0.03 },
      { kind: "step", x: 0.8, width: 0.25, height: 0.04 },
      { kind: "step", x: step.x + step.width, width: 0.1, height: 0.05 },
      { kind: "hurdle", x: 0.9, width: 0.1, height: 0.25 },
    ];
    const { left, right } = stepBevels(course, step);
    expect(left).toEqual({ run: 0.04, drop: expect.closeTo(0.01, 9) });
    expect(right).toBeUndefined();
  });

  test("画面に出す名前は、ハードルごとに1つ、続いた段をまとめて階段に1つ", () => {
    const marks = landmarks(OBSTACLE_COURSE);
    expect(marks.map((m) => m.name)).toEqual(["ハードル", "階段", "ハードル"]);
    const stairs = OBSTACLE_COURSE.filter((b) => b.kind === "step");
    const from = Math.min(...stairs.map((b) => b.x));
    const to = Math.max(...stairs.map((b) => b.x + b.width));
    expect(marks[1]?.x).toBeCloseTo((from + to) / 2);
    expect(marks[1]?.height).toBe(Math.max(...stairs.map((b) => b.height)));
  });
});
