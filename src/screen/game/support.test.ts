import { expect, it } from "vite-plus/test";
import {
  createFallingString,
  hasSupport,
  parseSupportStyle,
  stepFallingString,
  SUPPORT,
  SweatDrops,
} from "./support.ts";

it("支え糸の見た目は a・b・c だけを受け付ける", () => {
  for (const style of ["a", "b", "c"]) expect(parseSupportStyle(style)).toBe(style);
  for (const value of [null, "", "d", "A"]) expect(parseSupportStyle(value)).toBeUndefined();
});

it("ハードだけプレイ中の支え糸が無い", () => {
  expect(hasSupport("normal")).toBe(true);
  expect(hasSupport("hard")).toBe(false);
  expect(hasSupport("obstacle")).toBe(true);
});

it("切れた糸は長さをおおむね保ち、両端とも落ちる", () => {
  const initial = createFallingString({ x: 400, y: 100 }, { x: 420, y: 300 });
  let rope = initial;
  for (let i = 0; i < 60; i++) {
    rope = stepFallingString(rope, SUPPORT.cut.stepS);
    for (let j = 1; j < rope.length; j++) {
      const a = rope[j - 1]!;
      const b = rope[j]!;
      expect(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - b.length)).toBeLessThan(1);
    }
  }
  expect(initial[0]!.y).toBe(100);
  expect(rope[0]!.y).toBeGreaterThan(100);
  expect(rope.at(-1)!.y).toBeGreaterThan(300);
});

const head = { x: 400, y: 200, r: 20 };
const rng = () => 0.5;

it("汗の粒は同時に最大数を越えない", () => {
  const sweat = new SweatDrops();
  let maxAlive = 0;
  for (let i = 0; i < 600; i++) {
    sweat.update(1 / 60, true, head, rng);
    maxAlive = Math.max(maxAlive, sweat.drops.length);
  }
  expect(maxAlive).toBeGreaterThan(0);
  expect(maxAlive).toBeLessThanOrEqual(SUPPORT.sweat.max);
});

it("汗を止めると新しく出ず、出ていた粒は寿命で消える", () => {
  const { intervalS, lifeS } = SUPPORT.sweat;
  const sweat = new SweatDrops();
  // rng が 0.5 なら、間隔の真ん中で最初の粒が出る
  sweat.update((intervalS[0] + intervalS[1]) / 2, true, head, rng);
  const spawned = sweat.drops.length;
  expect(spawned).toBeGreaterThan(0);
  sweat.update(lifeS - 0.01, false, head, rng);
  expect(sweat.drops).toHaveLength(spawned);
  sweat.update(0.02, false, head, rng);
  expect(sweat.drops).toHaveLength(0);
  sweat.update(2, false, head, rng);
  expect(sweat.drops).toHaveLength(0);
});
