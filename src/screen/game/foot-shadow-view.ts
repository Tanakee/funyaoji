// 足元の影は障害物と同じ藍の網点で、手前に奥行きを付けて描く。c は以前の楕円の影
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

function drawAlignedShadow(
  g: Graphics,
  { x0, x1, surfaceY, strength, scale }: FootShadowShape,
): void {
  const pitch = COURSE_ART.dotPitch;
  const depth = FOOT_SHADOW.depthM * CM;
  const top = surfaceY * CM;
  const cx = ((x0 + x1) / 2) * CM;
  const halfWidth = ((x1 - x0) / 2) * CM * scale;
  let any = false;

  // 障害物と同じ格子に打ち、列の範囲だけを奥行きに沿って右へずらす
  for (let row = Math.ceil((top - depth) / (pitch / 2)); row * (pitch / 2) <= top; row++) {
    const y = row * (pitch / 2);
    const leanOffset = (top - y) * COURSE_ART.lean;
    const shift = row % 2 === 0 ? 0 : pitch / 2;
    const first = Math.ceil((cx - halfWidth + leanOffset - shift) / pitch);
    const last = Math.floor((cx + halfWidth + leanOffset - shift) / pitch);
    for (let col = first; col <= last; col++) {
      g.circle(col * pitch + shift, y, COURSE_ART.dotRadius);
      any = true;
    }
  }
  if (any) g.fill({ color: BACKDROP_COLORS.ink, alpha: COURSE_ART.shadowAlpha * strength });
}

function drawEllipseShadow(
  g: Graphics,
  { x0, x1, surfaceY, strength, scale }: FootShadowShape,
): void {
  const pitch = COURSE_ART.dotPitch;
  const depth = FOOT_SHADOW.depthM * CM;
  const cx = ((x0 + x1) / 2) * CM;
  const cd = depth / 2;
  const ax = ((x1 - x0) / 2) * CM * scale;
  const ad = cd * scale;
  const radius = BASE_RADIUS * strength;
  let any = false;

  // 足元の面から手前に向かって網点を並べる
  for (let row = 0; row * (pitch / 2) <= depth; row++) {
    const d = row * (pitch / 2);
    const shift = (row % 2) * (pitch / 2);
    const first = Math.ceil((cx - ax - shift) / pitch);
    const last = Math.floor((cx + ax - shift) / pitch);
    for (let col = first; col <= last; col++) {
      const x = col * pitch + shift;
      const falloff = 1 - ((x - cx) / ax) ** 2 - ((d - cd) / ad) ** 2;
      const r = radius * Math.sqrt(Math.max(0, falloff));
      if (r < 0.3) continue;
      g.circle(x + d * COURSE_ART.lean, surfaceY * CM - d, r);
      any = true;
    }
  }
  if (any) g.fill({ color: BACKDROP_COLORS.ink, alpha: 0.55 });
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
        const shape = footShadow(poses[shin], course, placedHurdles, style, COURSE_ART.shadowReach);
        if (!shape) continue;
        if (style === "c") drawEllipseShadow(graphics, shape);
        else drawAlignedShadow(graphics, shape);
      }
    },
  };
}
