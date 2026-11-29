import { describe, expect, test } from "vite-plus/test";
import {
  OBSTACLE_COURSE,
  STATION_COURSE,
  courseFor,
  floorHeightAt,
  landmarks,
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
