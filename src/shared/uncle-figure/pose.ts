import { imagePointInPart, imageTransform, type ArtSlot } from "../../screen/game/art.ts";
import {
  JOINT_SPECS,
  STRING_ANCHORS,
  TORSO_SIZE,
  type PartName,
  type Pose,
} from "../../screen/game/body.ts";
import { UNCLE_PLACEMENT } from "../../screen/game/uncle-art/placement.ts";
import { SEATS } from "../joints.ts";
import type { Joint } from "../messages.ts";

export type FigurePose = "hanging" | "standing" | "sitting";

interface Point {
  x: number;
  y: number;
}

const ANGLES: Record<FigurePose, { torso: number } & Record<Joint, number>> = {
  standing: { torso: 0, rightHip: 0, leftHip: 0, rightKnee: 0, leftKnee: 0 },
  hanging: { torso: -0.06, rightHip: 0.32, leftHip: -0.12, rightKnee: -0.45, leftKnee: -0.2 },
  sitting: { torso: 0.35, rightHip: 1.2, leftHip: 1.05, rightKnee: -0.25, leftKnee: -0.1 },
};

export const PART_SIZES = {
  head: { width: 237, height: 243 },
  torso: { width: 270, height: 444 },
  thigh: { width: 140, height: 376 },
  shin: { width: 173, height: 293 },
};

export const DRAW_ORDER = [
  { part: "leftThigh", slot: "thigh", joint: "leftHip" },
  { part: "leftShin", slot: "shin", joint: "leftKnee" },
  { part: "torso", slot: "head" },
  { part: "torso", slot: "torso" },
  { part: "rightThigh", slot: "thigh", joint: "rightHip" },
  { part: "rightShin", slot: "shin", joint: "rightKnee" },
] as const satisfies readonly { part: PartName; slot: ArtSlot; joint?: Joint }[];

export const IMAGE_TRANSFORMS = {
  head: imageTransform(UNCLE_PLACEMENT.head, PART_SIZES.head, "head"),
  torso: imageTransform(UNCLE_PLACEMENT.torso, PART_SIZES.torso, "torso"),
  thigh: imageTransform(UNCLE_PLACEMENT.thigh, PART_SIZES.thigh, "thigh"),
  shin: imageTransform(UNCLE_PLACEMENT.shin, PART_SIZES.shin, "shin"),
};

const IMAGE_CORNERS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
] as const;

function rotate({ x, y }: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

function worldPoint(pose: Pose, point: Point): Point {
  const offset = rotate(point, pose.rot);
  return { x: pose.x + offset.x, y: pose.y + offset.y };
}

function imageCorners(pose: Pose, slot: ArtSlot): Point[] {
  return IMAGE_CORNERS.map(([u, v]) =>
    worldPoint(pose, imagePointInPart(UNCLE_PLACEMENT[slot], PART_SIZES[slot], slot, u, v)),
  );
}

export function figurePose(name: FigurePose): Record<PartName, Pose> {
  const angles = ANGLES[name];
  const torso = { x: 0, y: TORSO_SIZE.hh, rot: angles.torso };

  function childPose(parent: Pose, joint: Joint): Pose {
    const spec = JOINT_SPECS[joint];
    const anchor = worldPoint(parent, spec.parentAnchor);
    const rot = parent.rot + angles[joint];
    const offset = rotate(spec.childAnchor, rot);
    return { x: anchor.x - offset.x, y: anchor.y - offset.y, rot };
  }

  const rightThigh = childPose(torso, "rightHip");
  const leftThigh = childPose(torso, "leftHip");
  const rightShin = childPose(rightThigh, "rightKnee");
  const leftShin = childPose(leftThigh, "leftKnee");
  const parts = { torso, rightThigh, leftThigh, rightShin, leftShin };
  const bottom = Math.min(
    ...[
      ...imageCorners(torso, "torso"),
      ...imageCorners(rightShin, "shin"),
      ...imageCorners(leftShin, "shin"),
    ].map(({ y }) => y),
  );
  for (const part of Object.values(parts)) part.y -= bottom;
  return parts;
}

export function stringPoint(parts: Record<PartName, Pose>, joint: Joint): Point {
  const anchor = STRING_ANCHORS[joint];
  const isShin = anchor.part === "leftShin" || anchor.part === "rightShin";
  return worldPoint(parts[anchor.part], isShin ? UNCLE_PLACEMENT.shin.stringAt : anchor);
}

export function figureBounds(parts: Record<PartName, Pose>) {
  const corners = DRAW_ORDER.flatMap(({ part, slot }) => imageCorners(parts[part], slot));
  return {
    left: Math.min(...corners.map(({ x }) => x)),
    right: Math.max(...corners.map(({ x }) => x)),
    top: Math.max(...corners.map(({ y }) => y)),
    bottom: Math.min(...corners.map(({ y }) => y)),
  };
}

export const HAND = {
  width: 203,
  height: 996,
  pixelsPerMeter: 600,
  wristY: 600,
  pinch: { x: 86, y: 986 },
  bandLeft: { x: 47, y: 648 },
  bandRightX: 138,
};

const HAND_X = [-0.73, -0.31, 0.11, 0.53] as const;

export function figureHands(parts: Record<PartName, Pose>) {
  const y = Math.max(...imageCorners(parts.torso, "head").map((corner) => corner.y)) + 0.35;
  return SEATS.map((joint, index) => ({
    joint,
    index,
    pinch: { x: HAND_X[index]!, y },
    mirrored: index >= 2,
  }));
}
