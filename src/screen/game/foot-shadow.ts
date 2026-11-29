// 足の当たり判定と足元の面から、影の範囲と濃さを求める（docs/screens.md の「足元の影」）
import { PART_SHAPES, type Pose } from "./body.ts";
import { floorHeightAt, hurdleParts, type Block, type HurdlePose } from "./course.ts";

export type FootShadowStyle = "a" | "b" | "c" | "off";

export function parseFootShadow(search: string): FootShadowStyle {
  const style = new URLSearchParams(search).get("shadow");
  return style === "b" || style === "c" || style === "off" ? style : "a";
}

export const FOOT_SHADOW = {
  // 影を地面の手前に伸ばす奥行き（m）
  depthM: 0.1,
  // 影が消える足裏の高さ（m）
  fadeHeightM: 0.35,
  // 影が消える直前の幅の倍率
  minScale: 0.55,
} as const;

type PlacedHurdle = { block: Block; pose: HurdlePose };
type Box = { ox: number; oy: number; hw: number; hh: number };

const foot = PART_SHAPES.rightShin.find((shape) => shape.tag === "foot");
const signs = [-1, 1] as const;

function boxBounds(box: Box, { x, y, rot }: Pose) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const sx of signs) {
    for (const sy of signs) {
      const lx = box.ox + sx * box.hw;
      const ly = box.oy + sy * box.hh;
      const wx = x + lx * cos - ly * sin;
      const wy = y + lx * sin + ly * cos;
      x0 = Math.min(x0, wx);
      x1 = Math.max(x1, wx);
      y0 = Math.min(y0, wy);
      y1 = Math.max(y1, wy);
    }
  }
  return { x0, x1, y0, y1 };
}

export function surfaceHeightAt(
  course: readonly Block[],
  hurdles: readonly PlacedHurdle[],
  x: number,
  belowY: number,
): number {
  const limitY = belowY + 0.01;
  const floorY = floorHeightAt(course, x);
  let surfaceY = floorY <= limitY ? floorY : 0;
  for (const { block, pose } of hurdles) {
    if (!pose.knocked) continue;
    for (const part of hurdleParts(block)) {
      const { x0, x1, y1 } = boxBounds(part, pose);
      if (x >= x0 && x <= x1 && y1 <= limitY) surfaceY = Math.max(surfaceY, y1);
    }
  }
  return surfaceY;
}

/** 縮める前の影の横の範囲と接地面の高さ（m）、濃さ（0〜1）、幅の倍率 */
export interface FootShadowShape {
  x0: number;
  x1: number;
  surfaceY: number;
  strength: number;
  scale: number;
}

export function footShadow(
  shin: Pose,
  course: readonly Block[],
  hurdles: readonly PlacedHurdle[],
  style: FootShadowStyle,
  /** 高さに対して影が右に伸びる割合（障害物の影と同じ値を渡す） */
  reach: number,
): FootShadowShape | undefined {
  if (style === "off" || foot?.kind !== "box") return undefined;
  const { x0, x1, y0: bottomY } = boxBounds(foot, shin);
  let surfaceY = 0;
  for (let i = 0; i <= 4; i++) {
    const x = x0 + ((x1 - x0) * i) / 4;
    surfaceY = Math.max(surfaceY, surfaceHeightAt(course, hurdles, x, bottomY));
  }
  const height = Math.max(0, bottomY - surfaceY);
  const strength = 1 - height / FOOT_SHADOW.fadeHeightM;
  if (strength <= 0.02) return undefined;
  const scale = FOOT_SHADOW.minScale + (1 - FOOT_SHADOW.minScale) * strength;
  if (style === "a") {
    const shift = reach * height;
    return { x0: x0 + shift, x1: x1 + reach * (2 * foot.hh) + shift, surfaceY, strength, scale };
  }
  return { x0, x1, surfaceY, strength, scale };
}
