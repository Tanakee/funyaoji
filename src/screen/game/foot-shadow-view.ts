// 足元の影を、藍の網点で描く。地面の白線と同じ傾きで、手前に奥行きを付ける（course-view.ts の段と同じ見せ方）
import { Graphics } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import type { PartName, Pose } from "./body.ts";
import type { Block, HurdlePose } from "./course.ts";
import { COURSE_ART } from "./course-view.ts";
import {
  FOOT_SHADOW,
  footShadow,
  type FootShadowShape,
  type FootShadowStyle,
} from "./foot-shadow.ts";

const CM = 100;
const BASE_RADIUS = 1.4;
const SHINS = ["leftShin", "rightShin"] as const;

function drawShadow(
  g: Graphics,
  { x0, x1, surfaceY, strength, scale }: FootShadowShape,
  style: Exclude<FootShadowStyle, "off">,
): void {
  const pitch = COURSE_ART.dotPitch;
  const band = style === "b";
  const depth = FOOT_SHADOW.depthM * CM;
  const cx = ((x0 + x1) / 2) * CM;
  const cd = depth / 2;
  const ax = ((x1 - x0) / 2) * CM * scale;
  const ad = cd * scale;
  const radius = band ? BASE_RADIUS * 0.85 : BASE_RADIUS * (style === "c" ? 1.15 : 1) * strength;
  let any = false;

  // 網点の格子を地面の座標に固定する
  for (let row = 0; row * (pitch / 2) <= (band ? depth * 0.6 : depth); row++) {
    const d = row * (pitch / 2);
    const shift = (row % 2) * (pitch / 2);
    const first = Math.ceil((cx - ax - shift) / pitch);
    const last = Math.floor((cx + ax - shift) / pitch);
    for (let col = first; col <= last; col++) {
      const x = col * pitch + shift;
      const falloff = band ? 1 : 1 - ((x - cx) / ax) ** 2 - ((d - cd) / ad) ** 2;
      const r = radius * Math.sqrt(Math.max(0, falloff));
      if (r < 0.3) continue;
      g.circle(x + d * COURSE_ART.lean, surfaceY * CM - d, r);
      any = true;
    }
  }
  if (any) g.fill({ color: BACKDROP_COLORS.ink, alpha: FOOT_SHADOW.alpha * (band ? strength : 1) });
}

export function createFootShadows(style: FootShadowStyle): {
  graphics: Graphics;
  update(
    poses: Record<PartName, Pose>,
    course: readonly Block[],
    hurdles: readonly HurdlePose[] | undefined,
  ): void;
} {
  const graphics = new Graphics();
  graphics.scale.set(1 / CM);

  return {
    graphics,
    update(poses, course, hurdles) {
      graphics.clear();
      if (style === "off") return;
      const placedHurdles: { block: Block; pose: HurdlePose }[] = [];
      if (hurdles) {
        let index = 0;
        for (const block of course) {
          if (block.kind !== "hurdle") continue;
          const pose = hurdles[index++];
          if (pose) placedHurdles.push({ block, pose });
        }
      }
      for (const shin of SHINS) {
        const shape = footShadow(poses[shin], course, placedHurdles, style);
        if (shape) drawShadow(graphics, shape, style);
      }
    },
  };
}
