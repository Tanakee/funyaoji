import { JOINT_SPECS } from "../screen/game/body.ts";
import type { Joint } from "../shared/messages.ts";
import { JOINT_LABELS } from "./joints.ts";
import { MAX_ANGLE } from "./tilt.ts";

export const STAGE_WIDTH = 320;
export const STAGE_HEIGHT = 608;
export const SCALE_X = 88;
export const Y90 = 170;
export const Y0 = 330;
export const FINGER_X = 205;
export const PART_SCALE = 0.5;

const HIP = { x: 150, y: 400 };
const KNEE = { x: 215, y: 470 };
const FIXED_THIGH_ANGLE = 0.5;

// 原画の座標をステージ上の回転軸と糸の付け所に使う。
const THIGH_HIP = { x: 74.5, y: 76.3 };
const THIGH_KNEE = { x: 74.5, y: 323.1 };
const THIGH_ATTACH = { x: 110.3, y: 323.1 };
const SHIN_KNEE = { x: 51, y: 44.3 };
const SHIN_ATTACH = { x: 19.1, y: 271.1 };

type Point = { x: number; y: number };

export function tiltFraction(angle: number | undefined): number {
  return Math.min(1, Math.max(0, (angle ?? 0) / MAX_ANGLE));
}

export function fingerY(t: number): number {
  return Y0 - t * (Y0 - Y90);
}

export function jointAngle(joint: Joint, t: number): number {
  const [start, end] = JOINT_SPECS[joint].range;
  return start + t * (end - start);
}

function partTransform(position: Point, angle: number, pivot: Point): string {
  return `translate(${position.x}px, ${position.y}px) rotate(${angle}rad) translate(${
    -pivot.x * PART_SCALE
  }px, ${-pivot.y * PART_SCALE}px)`;
}

function pointOnPart(point: Point, position: Point, angle: number, pivot: Point): Point {
  const x = (point.x - pivot.x) * PART_SCALE;
  const y = (point.y - pivot.y) * PART_SCALE;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: position.x + x * cos - y * sin, y: position.y + x * sin + y * cos };
}

export const FIXED_THIGH_TRANSFORM = partTransform(KNEE, -FIXED_THIGH_ANGLE, THIGH_KNEE);

export function legGeometry(joint: Joint, t: number) {
  const angle = jointAngle(joint, t);
  // ステージは下が +y なので、物理演算の角度の符号を反転する。
  if (JOINT_LABELS[joint].hip) {
    const thighAngle = -angle;
    const knee = pointOnPart(THIGH_KNEE, HIP, thighAngle, THIGH_HIP);
    return {
      thigh: partTransform(HIP, thighAngle, THIGH_HIP),
      shin: partTransform(knee, 0, SHIN_KNEE),
      attach: pointOnPart(THIGH_ATTACH, HIP, thighAngle, THIGH_HIP),
    };
  }

  const shinAngle = -(FIXED_THIGH_ANGLE + angle);
  return {
    thigh: FIXED_THIGH_TRANSFORM,
    shin: partTransform(KNEE, shinAngle, SHIN_KNEE),
    attach: pointOnPart(SHIN_ATTACH, KNEE, shinAngle, SHIN_KNEE),
  };
}

/**
 * 指先から糸の付け所まで、糸の箱を伸ばす transform。boxHeight は糸の箱の高さ（px）。
 * 絵を小さく縮めて出す所（ひとりで遊ぶページの札）では、1px の箱を何百倍にも伸ばすと、画素にそろえて太った箱のぶん糸の先が付け所より伸びるので、箱を高くして渡す
 */
export function threadTransform(y: number, attach: Point, boxHeight = 1): string {
  const dx = attach.x - FINGER_X;
  const dy = attach.y - y;
  // 糸の箱は下向きなので、下向きを基準に回転する。
  const angle = Math.atan2(-dx, dy);
  return `translate(${FINGER_X}px, ${y}px) rotate(${angle}rad) scaleY(${Math.hypot(dx, dy) / boxHeight})`;
}

export type HandPose = "idle" | "pull";

export function nextHandPose(pose: HandPose, t: number): HandPose {
  if (t > 0.55) return "pull";
  if (t < 0.45) return "idle";
  return pose;
}
