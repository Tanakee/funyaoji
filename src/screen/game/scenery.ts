// 校庭の遠景（校舎・木・本部テント・観客・表彰台）の並びと、層ごとのテクスチャを作る処理
import {
  Container,
  FillPattern,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  type Renderer,
  type Texture,
} from "pixi.js";
import { mixRgb } from "./strings.ts";

export const SCENERY_COLORS = {
  paper: 0xf3ead7,
  face: 0xfbf8f0,
  ink: 0x1f3a68,
} as const;

export const SCENERY_PIECES = ["school", "tent", "crowdA", "crowdB", "tree", "podium"] as const;
export type SceneryPiece = (typeof SCENERY_PIECES)[number];

/**
 * 部品の画像。大きさは 1280×720 での px（アトラスの meta.scale で合わせてある）で、
 * defaultAnchor.y が地面の位置。無い部品は Graphics の刷りで描く
 */
export type SceneryArt = Partial<Record<SceneryPiece, Texture>>;

export type SceneryLayerName = "far" | "mid";

interface Placement {
  piece: SceneryPiece;
  /** 部品の左端（1280×720 での px） */
  x: number;
  /** 画像が無いときに Graphics で描く、地面から上の高さ（1280×720 での px）。画像はそのままの大きさで置く */
  height: number;
  flip?: boolean;
}

export interface SceneryLayerSpec {
  name: SceneryLayerName;
  /** カメラが 1 動くときに動く量。遠いほど小さい */
  parallax: number;
  /** 横に繰り返す1枚の幅と高さ（1280×720 での px）。下端が地面の線に合う */
  width: number;
  height: number;
  /** ロビー（スタートラインが画面の中央）で、画面の中央に来る x */
  centerX: number;
  /** 地の刷りの濃さ。藍を紙に混ぜる割合 */
  tone: number;
  /** 層の不透明度。遠いほど薄くして、奥行きを出す */
  alpha: number;
  pieces: readonly Placement[];
}

/** 校舎の画像は横に繋がる絵なので、遠景の1周にこの枚数を並べる */
const SCHOOL_REPEAT = 3;

/**
 * 遠い順。カメラはプレイ中に 10m（1280×720 で約 1400px）動くので、遠景は約 170px、中景は約 430px しか動かない。
 * 幅を画面より広くとり、繰り返しの継ぎ目が 10m の間に見えないようにする
 */
export const SCENERY_LAYERS: readonly SceneryLayerSpec[] = [
  {
    name: "far",
    parallax: 0.12,
    width: 2000,
    height: 280,
    centerX: 1000,
    tone: 0.08,
    alpha: 0.7,
    pieces: [
      { piece: "tree", x: 300, height: 150 },
      { piece: "school", x: 470, height: 250 },
      { piece: "tree", x: 1440, height: 170, flip: true },
      { piece: "tree", x: 1840, height: 160 },
    ],
  },
  {
    name: "mid",
    parallax: 0.3,
    width: 2000,
    height: 190,
    centerX: 760,
    tone: 0.15,
    alpha: 1,
    pieces: [
      { piece: "crowdA", x: 0, height: 100 },
      { piece: "crowdB", x: 400, height: 104 },
      { piece: "tent", x: 860, height: 170 },
      { piece: "podium", x: 1160, height: 54 },
      { piece: "crowdA", x: 1330, height: 104, flip: true },
      { piece: "tree", x: 1760, height: 180, flip: true },
    ],
  },
];

export const CROWD_PIECES = ["crowdA", "crowdB"] as const;
export type CrowdPiece = (typeof CROWD_PIECES)[number];

export function crowdPlacements(spec: SceneryLayerSpec) {
  return spec.pieces.filter(
    (placement): placement is Placement & { piece: CrowdPiece } =>
      placement.piece === "crowdA" || placement.piece === "crowdB",
  );
}

export const TENT_LABEL = "町内会 本部";
export const SCENERY_FONT_FAMILY = '"Zen Old Mincho", serif';

/** 焼くときの解像度。幅 2000px で GPU の上限 4096 に収める */
const BAKE_RESOLUTION = 2;

interface Paint {
  body: number;
  shade: number;
  dots: FillPattern;
  dotsAlpha: number;
}

function paintFor(tone: number, dots: FillPattern): Paint {
  const { paper, ink } = SCENERY_COLORS;
  return {
    body: mixRgb(paper, ink, tone),
    shade: mixRgb(paper, ink, tone * 1.9),
    dots,
    dotsAlpha: Math.min(1, tone * 1.6),
  };
}

/** 網点を重ねる。藍の点を FillPattern で敷く */
function dotted(g: Graphics, paint: Paint): Graphics {
  return g.fill({ fill: paint.dots, alpha: paint.dotsAlpha });
}

// 部品は、左下を (0, 0) にして上を -y に描く。戻り値の width は部品の幅

function drawSchool(height: number, paint: Paint): { node: Container; width: number } {
  const h = height;
  const w = h * 3.8;
  const g = new Graphics();
  const bodyTop = -h * 0.8;
  // 中央の階段室だけ1段高い
  g.rect(w * 0.46, -h, w * 0.09, h).fill(paint.body);
  g.rect(w * 0.455, -h - 6, w * 0.1, 8).fill(paint.shade);
  g.rect(0, bodyTop, w, -bodyTop).fill(paint.body);
  g.rect(-6, bodyTop - 8, w + 12, 10).fill(paint.shade);
  const floors = 3;
  const floorH = -bodyTop / floors;
  for (let f = 0; f < floors; f++) {
    const top = bodyTop + f * floorH;
    g.rect(0, top + floorH - 4, w, 4).fill(paint.shade);
    for (let x = 18; x + 26 < w; x += 38) {
      if (x > w * 0.44 && x < w * 0.56) continue;
      g.rect(x, top + floorH * 0.2, 26, floorH * 0.52);
      dotted(g, paint);
    }
  }
  // 階段室の縦長の窓
  for (let f = 0; f < 4; f++) {
    g.rect(w * 0.49, -h + 18 + f * h * 0.22, w * 0.03, h * 0.12);
    dotted(g, paint);
  }
  // 足もとの影
  g.rect(0, -h * 0.12, w, h * 0.12);
  dotted(g, paint);
  return { node: g, width: w };
}

function drawTree(height: number, paint: Paint): { node: Container; width: number } {
  const h = height;
  const w = h * 0.78;
  const g = new Graphics();
  g.rect(w * 0.46, -h * 0.38, w * 0.08, h * 0.38).fill(paint.shade);
  const blobs: [number, number, number][] = [
    [0.5, 0.62, 0.3],
    [0.28, 0.5, 0.24],
    [0.72, 0.5, 0.24],
    [0.4, 0.78, 0.2],
    [0.62, 0.8, 0.19],
  ];
  for (const [bx, by, br] of blobs) g.circle(w * bx, -h * by, h * br).fill(paint.body);
  // 右下の陰に網点
  for (const [bx, by, br] of blobs.slice(1, 3)) {
    g.circle(w * bx + h * 0.04, -h * by + h * 0.05, h * br * 0.8);
    dotted(g, paint);
  }
  return { node: g, width: w };
}

function drawTent(height: number, paint: Paint): { node: Container; width: number } {
  const { face, ink, paper } = SCENERY_COLORS;
  const h = height;
  const w = h * 1.9;
  const node = new Container();
  const g = new Graphics();
  const eave = -h * 0.7;
  const valance = h * 0.17;
  // テントの下の陰
  g.rect(0, eave, w, -eave);
  dotted(g, paint);
  // 屋根：藍と白の縦縞
  const stripes = 8;
  for (let i = 0; i < stripes; i++) {
    const x0 = -10 + ((w + 20) * i) / stripes;
    const x1 = -10 + ((w + 20) * (i + 1)) / stripes;
    const top = (x: number) => eave - h * 0.3 * (1 - Math.abs(x - w / 2) / (w / 2 + 10));
    g.poly([x0, eave, x0, top(x0), x1, top(x1), x1, eave]).fill(i % 2 === 0 ? paint.shade : face);
  }
  // 柱と机
  for (const px of [0, w / 2 - 3, w - 6]) g.rect(px, eave, 6, -eave).fill(paint.shade);
  // 机に座る役員の影
  for (const [px, s] of [
    [0.25, 1],
    [0.42, 0.92],
    [0.62, 1.05],
    [0.78, 0.95],
  ] as const) {
    const cx = w * px;
    g.circle(cx, -h * 0.4 * s, h * 0.065).fill(paint.body);
    g.roundRect(cx - h * 0.08, -h * 0.33 * s, h * 0.16, h * 0.2, h * 0.05).fill(paint.body);
  }
  g.rect(w * 0.12, -h * 0.22, w * 0.76, h * 0.05).fill(paint.shade);
  g.rect(w * 0.15, -h * 0.17, 4, h * 0.17).fill(paint.shade);
  g.rect(w * 0.85 - 4, -h * 0.17, 4, h * 0.17).fill(paint.shade);
  // 幕
  g.rect(-10, eave, w + 20, valance)
    .fill(face)
    .stroke({ color: paint.shade, width: 2 });
  node.addChild(g);
  const label = new Text({
    text: TENT_LABEL,
    style: {
      fontFamily: SCENERY_FONT_FAMILY,
      fontWeight: "900",
      fontSize: valance * 0.72,
      fill: mixRgb(paper, ink, 0.55),
      letterSpacing: valance * 0.12,
    },
    resolution: BAKE_RESOLUTION,
  });
  label.anchor.set(0.5);
  label.position.set(w / 2, eave + valance / 2);
  node.addChild(label);
  return { node, width: w };
}

type Hat = "none" | "boater" | "cap" | "parasol" | "camera";
const CROWD_A: readonly [number, Hat][] = [
  [0.96, "boater"],
  [0.88, "parasol"],
  [1, "none"],
  [0.9, "cap"],
  [0.98, "camera"],
  [0.86, "none"],
];
const CROWD_B: readonly [number, Hat][] = [
  [0.92, "cap"],
  [1, "camera"],
  [0.9, "none"],
  [0.97, "parasol"],
  [0.94, "boater"],
  [0.88, "none"],
  [1, "boater"],
];

function drawCrowd(
  height: number,
  paint: Paint,
  people: readonly [number, Hat][],
): { node: Container; width: number } {
  const h = height;
  const step = h * 0.27;
  const w = step * (people.length + 1.2);
  const g = new Graphics();
  people.forEach(([scale, hat], i) => {
    const ph = h * scale * 0.88;
    const cx = step * (i + 0.9);
    const sh = h * 0.15;
    const headR = h * 0.085;
    const headY = -ph + headR;
    const neckY = headY + headR * 0.9;
    const waistY = -ph * 0.44;
    // 肩から腰へすぼまる胴、脚2本、首と頭
    const torso = [
      cx - sh,
      neckY + headR * 0.5,
      cx + sh,
      neckY + headR * 0.5,
      cx + sh * 0.85,
      waistY,
      cx - sh * 0.85,
      waistY,
    ];
    g.poly(torso).fill(paint.body);
    // ズボンは1つの塊にし、裾だけ分ける（細い脚だと杭に見える）
    g.poly([
      cx - sh * 0.85,
      waistY,
      cx + sh * 0.85,
      waistY,
      cx + sh * 0.8,
      0,
      cx - sh * 0.8,
      0,
    ]).fill(paint.body);
    g.rect(cx - sh * 0.06, waistY * 0.45, sh * 0.12, -waistY * 0.45).fill(SCENERY_COLORS.paper);
    g.rect(cx - headR * 0.4, neckY - 1, headR * 0.8, headR * 0.7).fill(paint.body);
    g.circle(cx, headY, headR).fill(paint.body);
    if (hat === "boater") {
      g.ellipse(cx, headY - headR * 0.45, headR * 1.7, headR * 0.3).fill(paint.shade);
      g.rect(cx - headR * 0.9, headY - headR * 1.25, headR * 1.8, headR * 0.85).fill(paint.shade);
    } else if (hat === "cap") {
      g.ellipse(cx, headY - headR * 0.5, headR * 1.05, headR * 0.7).fill(paint.shade);
      g.rect(cx, headY - headR * 0.4, headR * 1.5, headR * 0.25).fill(paint.shade);
    } else if (hat === "parasol") {
      const r = h * 0.22;
      const top = headY - headR * 1.6;
      g.moveTo(cx - r, top + r * 0.35)
        .quadraticCurveTo(cx, top - r * 0.75, cx + r, top + r * 0.35)
        .closePath()
        .fill(paint.shade);
      g.rect(cx - 1, top, 2, headR * 2.4).fill(paint.shade);
    } else if (hat === "camera") {
      // 8ミリカメラを顔の前に構える
      g.rect(cx + headR * 0.6, headY - headR * 0.6, headR * 1.6, headR * 1.1).fill(paint.shade);
      g.rect(cx + headR * 2.2, headY - headR * 0.35, headR * 0.6, headR * 0.6).fill(paint.shade);
      g.poly([
        cx + sh * 0.6,
        neckY + headR,
        cx + headR * 1.2,
        headY + headR * 0.5,
        cx + headR * 1.4,
        headY + headR,
        cx + sh,
        neckY + headR * 1.6,
      ]).fill(paint.body);
    }
    // 体の陰の側に網点
    g.poly([
      cx,
      neckY + headR * 0.5,
      cx + sh,
      neckY + headR * 0.5,
      cx + sh * 0.85,
      waistY,
      cx,
      waistY,
    ]);
    dotted(g, paint);
  });
  return { node: g, width: w };
}

function drawPodium(height: number, paint: Paint): { node: Container; width: number } {
  const { face, ink, paper } = SCENERY_COLORS;
  const h = height;
  const block = h * 1.1;
  const w = block * 3;
  const node = new Container();
  const g = new Graphics();
  const steps: [number, number, string][] = [
    [0, 0.68, "2"],
    [1, 1, "1"],
    [2, 0.5, "3"],
  ];
  for (const [i, s, n] of steps) {
    g.rect(i * block, -h * s, block, h * s)
      .fill(face)
      .stroke({ color: paint.shade, width: 2 });
    const t = new Text({
      text: n,
      style: {
        fontFamily: SCENERY_FONT_FAMILY,
        fontWeight: "900",
        fontSize: h * 0.34,
        fill: mixRgb(paper, ink, 0.45),
      },
      resolution: BAKE_RESOLUTION,
    });
    t.anchor.set(0.5);
    t.position.set(i * block + block / 2, -h * s + h * 0.24);
    node.addChild(t);
  }
  node.addChildAt(g, 0);
  return { node, width: w };
}

function drawPlaceholder(
  piece: SceneryPiece,
  height: number,
  paint: Paint,
): { node: Container; width: number } {
  switch (piece) {
    case "school":
      return drawSchool(height, paint);
    case "tree":
      return drawTree(height, paint);
    case "tent":
      return drawTent(height, paint);
    case "crowdA":
      return drawCrowd(height, paint, CROWD_A);
    case "crowdB":
      return drawCrowd(height, paint, CROWD_B);
    case "podium":
      return drawPodium(height, paint);
  }
}

function drawImage(texture: Texture): { node: Container; width: number } {
  // 地面の位置は、アトラスの anchor（texture.defaultAnchor）が持つ
  return { node: new Sprite(texture), width: texture.width };
}

/** 生け垣：遠景の足もとを、繰り返しの継ぎ目なしに隠す */
function drawHedge(spec: SceneryLayerSpec, paint: Paint): Graphics {
  const g = new Graphics();
  const bumps = Math.round(spec.width / 28);
  const r = spec.width / bumps / 2;
  for (let i = 0; i <= bumps; i++) g.circle(i * r * 2, -10, r * 1.15).fill(paint.body);
  g.rect(0, -10, spec.width, 10).fill(paint.body);
  g.rect(0, -8, spec.width, 8);
  dotted(g, paint);
  return g;
}

/**
 * 1つの層を、横に繰り返せる1枚のテクスチャに焼く。
 * 右端をまたぐ部品は、左端にも同じものを置いて継ぎ目をなくす
 */
export function bakeSceneryLayer(
  renderer: Renderer,
  spec: SceneryLayerSpec,
  art: SceneryArt,
  dots: FillPattern,
  skip?: ReadonlySet<SceneryPiece>,
): Texture {
  const paint = paintFor(spec.tone, dots);
  const root = new Container();
  const ground = new Container();
  ground.y = spec.height;
  root.addChild(ground);
  const school = spec.name === "far" ? art.school : undefined;
  // 校舎の画像は横に繋がるので、その幅の整数倍を1周にする
  const layerWidth = school ? school.width * SCHOOL_REPEAT : spec.width;
  const pieces: readonly Placement[] = school
    ? [
        ...Array.from({ length: SCHOOL_REPEAT }, (_, i) => ({
          piece: "school" as const,
          x: i * school.width,
          height: 0,
        })),
        ...spec.pieces.filter((p) => p.piece !== "school"),
      ]
    : spec.pieces;
  for (const { piece, x, height, flip } of pieces) {
    if (skip?.has(piece)) continue;
    const image = art[piece];
    for (const offset of [0, -layerWidth, layerWidth]) {
      const { node, width } = image ? drawImage(image) : drawPlaceholder(piece, height, paint);
      const left = x + offset;
      if (left + width <= 0 || left >= layerWidth) {
        node.destroy({ children: true });
        continue;
      }
      if (flip) {
        node.scale.x *= -1;
        node.x = left + width;
      } else {
        node.x = left;
      }
      ground.addChild(node);
    }
  }
  if (spec.name === "far" && !school) ground.addChild(drawHedge(spec, paint));
  const texture = renderer.generateTexture({
    target: root,
    frame: new Rectangle(0, 0, layerWidth, spec.height),
    resolution: BAKE_RESOLUTION,
    antialias: true,
  });
  // 画像のテクスチャは Assets のものなので、Sprite だけを壊す
  root.destroy({ children: true });
  return texture;
}

/**
 * 層の繰り返しをずらす量（画面の px）。ロビー（世界の原点が画面の中央）で centerX が画面の中央に来て、
 * そこからカメラの動きの parallax 倍だけ動く
 */
export function sceneryOffset(
  spec: SceneryLayerSpec,
  width: number,
  ui: number,
  worldOriginX: number,
): number {
  return width / 2 - spec.centerX * ui + (worldOriginX - width / 2) * spec.parallax;
}
