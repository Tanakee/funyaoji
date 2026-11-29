import { describe, expect, it } from "vite-plus/test";
import {
  EXPRESSIONS,
  imagePointInPart,
  imageTransform,
  type ArtSlot,
  type PartImage,
} from "./art.ts";
import { PART_SHAPES, type Pose, type ShapeSpec } from "./body.ts";
import { PLACEHOLDER_ART } from "./uncle-art/placeholder/placeholder.ts";
import { UNCLE_ART } from "./uncle-art/uncle-art.ts";

function bounds(shapes: ShapeSpec[]) {
  const extent = (shape: ShapeSpec) =>
    shape.kind === "box" ? { x: shape.hw, y: shape.hh } : { x: shape.r, y: shape.r };
  return {
    left: Math.min(...shapes.map((s) => s.ox - extent(s).x)),
    right: Math.max(...shapes.map((s) => s.ox + extent(s).x)),
    top: Math.max(...shapes.map((s) => s.oy + extent(s).y)),
    bottom: Math.min(...shapes.map((s) => s.oy - extent(s).y)),
  };
}

function toWorld({ x, y }: { x: number; y: number }, pose: Pose) {
  return {
    x: pose.x + x * Math.cos(pose.rot) - y * Math.sin(pose.rot),
    y: pose.y + x * Math.sin(pose.rot) + y * Math.cos(pose.rot),
  };
}

const pose = { x: 2.3, y: 1.4, rot: -0.73 };
const corners = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const;

function expectCorners(
  image: PartImage | undefined,
  slot: ArtSlot,
  width: number,
  height: number,
  expectedCorners: { x: number; y: number }[],
) {
  if (!image) throw new Error(`Missing test image for ${slot}`);
  corners.forEach(([u, v], i) => {
    const actual = toWorld(imagePointInPart(image, { width, height }, slot, u, v), pose);
    const expected = toWorld(expectedCorners[i], pose);
    expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(1e-9);
  });
}

describe("部位画像と物理形状の位置合わせ", () => {
  const { thigh, shin, torso, head } = PLACEHOLDER_ART;
  const bodyShapes = PART_SHAPES.torso.filter((s) => s.tag === "torso");
  const headShapes = PART_SHAPES.torso.filter((s) => s.tag === "head");
  it.each([
    { slot: "thigh", image: thigh, width: 70, height: 241, shapes: PART_SHAPES.rightThigh },
    { slot: "shin", image: shin, width: 220, height: 234, shapes: PART_SHAPES.rightShin },
    { slot: "torso", image: torso, width: 240, height: 373, shapes: bodyShapes },
    { slot: "head", image: head?.normal, width: 120, height: 120, shapes: headShapes },
    { slot: "head", image: head?.fell, width: 120, height: 120, shapes: headShapes },
  ] as const)("$slot の画像の四隅が物理形状の外接矩形と重なる", (test) => {
    const { left, right, top, bottom } = bounds(test.shapes);
    expectCorners(test.image, test.slot, test.width, test.height, [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ]);
  });

  it("画像の回転と基準点を指定しても、ももの四隅を合わせられる", () => {
    const { left, right, top, bottom } = bounds(PART_SHAPES.rightThigh);
    const image: PartImage = {
      src: "thigh.png",
      width: top - bottom,
      height: right - left,
      rotation: Math.PI / 2,
      anchor: { x: 0, y: 1 },
      at: { x: right, y: bottom },
    };
    expectCorners(image, "thigh", 100, 100, [
      { x: left, y: bottom },
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
    ]);
  });
});

const pngs = import.meta.glob<string>("./uncle-art/*.png", {
  eager: true,
  import: "default",
  query: "?inline",
});

function pngSize(src: string) {
  const filename = new URL(src).pathname.split("/").at(-1);
  const url = pngs[`./uncle-art/${filename}`];
  // PNG の先頭24バイトに、画像の幅と高さが入る
  const start = url.indexOf(",") + 1;
  const header = Uint8Array.from(atob(url.slice(start, start + 32)), (char) => char.charCodeAt(0));
  const view = new DataView(header.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("町内会のお父さんの部位画像", () => {
  const { torso, thigh, shin, head } = UNCLE_ART;
  const torsoCenter = PART_SHAPES.torso.find((shape) => shape.tag === "torso")!;
  const headCenter = PART_SHAPES.torso.find((shape) => shape.tag === "head")!;

  it.each([
    { slot: "torso", image: torso, px: 135.1, py: 195.9, center: torsoCenter },
    { slot: "thigh", image: thigh, px: 74.5, py: 199.7, center: PART_SHAPES.rightThigh[0] },
    { slot: "shin", image: shin, px: 173.0, py: 149.7, center: PART_SHAPES.rightShin[0] },
    ...EXPRESSIONS.map((expression) => ({
      slot: "head" as const,
      image: head[expression],
      px: 125.4,
      py: 114.5,
      center: headCenter,
    })),
  ] as const)("$slot の画像の基準点が物理形状の中心に重なる", (test) => {
    const size = pngSize(test.image.src);
    const point = imagePointInPart(
      test.image,
      size,
      test.slot,
      test.px / size.width,
      test.py / size.height,
    );
    expect(point.x).toBeCloseTo(test.center.ox, 9);
    expect(point.y).toBeCloseTo(test.center.oy, 9);
  });

  it("すねの画像の靴の裏の両端が、物理の足の裏の両端に 1 cm 以内で重なる", () => {
    const foot = PART_SHAPES.rightShin.find((shape) => shape.tag === "foot")!;
    if (foot.kind !== "box") throw new Error("足は箱の形");
    const size = pngSize(shin.src);
    // 画像の靴の、かかとの端・つま先の端・裏の px（295×293 の画像で、不透明な所の端）
    const heel = imagePointInPart(shin, size, "shin", 9 / size.width, 290 / size.height);
    const toe = imagePointInPart(shin, size, "shin", 234 / size.width, 290 / size.height);
    expect(Math.abs(heel.x - (foot.ox - foot.hw))).toBeLessThan(0.01);
    expect(Math.abs(toe.x - (foot.ox + foot.hw))).toBeLessThan(0.01);
    expect(Math.abs(heel.y - (foot.oy - foot.hh))).toBeLessThan(0.01);
  });

  it("4つの頭の画像は寸法と置き方がそろっている", () => {
    const size = { width: 237, height: 243 };
    const normal = imageTransform(head.normal, size, "head");
    expect(head.normal.width).toBe(237 / 512);
    for (const expression of EXPRESSIONS) {
      const image = head[expression];
      expect(pngSize(image.src)).toEqual(size);
      expect(imageTransform(image, size, "head")).toEqual(normal);
    }
  });
});
