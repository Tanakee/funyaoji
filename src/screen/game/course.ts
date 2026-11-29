// コースに置く障害物（docs/game.md の「障害物モード」）。物理（sim.ts）と描画（view.ts）が同じ表を読む。
// DOM にも PixiJS にも依存しない
import type { Mode } from "../../shared/messages.ts";

/**
 * コースの障害物。x は前の端（スタートラインからの m）、width は奥行き、height は地面からの高さ（m）。
 * step は地面に固定した、乗って進む段。hurdle は越えるもので、物理で動き、蹴ると倒れる（形は hurdleParts）
 */
export interface Block {
  kind: "hurdle" | "step";
  x: number;
  width: number;
  height: number;
  bevel?: { run: number; drop: number };
}

/** 階段。from から段を height ずつ count 段上り、上の面を topWidth 進んだあと、同じ段で下りる */
function stairs(from: number, count: number, tread: number, rise: number, topWidth: number) {
  const blocks: Block[] = [];
  for (let i = 0; i < count; i++) {
    blocks.push({
      kind: "step",
      x: from + i * tread,
      width: tread,
      height: rise * (i + 1),
      bevel: STAIR_BEVEL,
    });
  }
  const top = from + count * tread;
  blocks.push({
    kind: "step",
    x: top,
    width: topWidth,
    height: rise * (count + 1),
    bevel: STAIR_BEVEL,
  });
  for (let i = 0; i < count; i++) {
    blocks.push({
      kind: "step",
      x: top + topWidth + i * tread,
      width: tread,
      height: rise * (count - i),
      bevel: STAIR_BEVEL,
    });
  }
  return blocks;
}

// 高さは、お手本の歩き方とその変形を物理で走らせて決めた（docs/game.md の「障害物モード」）。
// 1段は 8cm にすると、ゴールできる歩き方が急に減る。ハードルは倒れるので、脚が上がる高さより高くできる
export const HURDLE = { width: 0.05, height: 0.25 } as const;

/**
 * 倒れるハードルの形。上の横木（角材）を細い支柱で立て、足元に台を付ける。
 * 倒れると、台の幅の高さ（約 6cm。前の固定の箱と同じくらい）だけが地面に残り、つまずくことがある
 */
export const HURDLE_FORM = {
  /** 横木の高さ（m）。幅は Block の width */
  barHeight: 0.04,
  /** 支柱の幅（m） */
  postWidth: 0.016,
  /** 台の幅と厚み（m）。幅が狭いほど倒れやすい */
  baseWidth: 0.06,
  baseHeight: 0.014,
  /** 密度（kg/m²）。高さ 25cm のとき、3つを合わせて約 1.5kg */
  density: 250,
  friction: 0.8,
} as const;

/** ハードルの部品。座標は、ハードルの体の原点（立てたときの、支柱の真下の地面）から（m、上が +y） */
export interface HurdlePart {
  name: "base" | "post" | "bar";
  ox: number;
  oy: number;
  hw: number;
  hh: number;
}

export function hurdleParts(b: Block): HurdlePart[] {
  const f = HURDLE_FORM;
  const postH = b.height - f.barHeight - f.baseHeight;
  return [
    { name: "base", ox: 0, oy: f.baseHeight / 2, hw: f.baseWidth / 2, hh: f.baseHeight / 2 },
    { name: "post", ox: 0, oy: f.baseHeight + postH / 2, hw: f.postWidth / 2, hh: postH / 2 },
    {
      name: "bar",
      ox: 0,
      oy: b.height - f.barHeight / 2,
      hw: b.width / 2,
      hh: f.barHeight / 2,
    },
  ];
}

/** ハードルの体の原点の、立てたときの位置（m） */
export function hurdleOrigin(b: Block): { x: number; y: number } {
  return { x: b.x + b.width / 2, y: 0 };
}

/** ハードルの、いまの位置と傾き。描画が読む */
export interface HurdlePose {
  x: number;
  y: number;
  rot: number;
  /** 倒れたか。いちど倒れたら、起き上がっても true のまま */
  knocked: boolean;
}
export const STAIR = { from: 4.3, count: 3, tread: 0.5, rise: 0.06, topWidth: 1.0 } as const;
// 足の箱の角が段の縦の面に引っかかりにくいように、角を斜めに落とす
const STAIR_BEVEL = { run: 0.06, drop: 0.04 } as const;

/** 障害物モードのコース。決まった場所に置く（毎回同じ） */
export const OBSTACLE_COURSE: readonly Block[] = [
  { kind: "hurdle", x: 2.4, ...HURDLE },
  ...stairs(STAIR.from, STAIR.count, STAIR.tread, STAIR.rise, STAIR.topWidth),
  { kind: "hurdle", x: 9.0, ...HURDLE },
];

export const STATION_SILL = { width: 0.1, height: 0.06 } as const;
// 足の箱の角が縁石に引っかかりにくいように、上の両角を斜めに落とす
const STATION_SILL_BEVEL = { run: 0.03, drop: 0.03 } as const;

/** 駅のコース。改札側と電車側の縁石の間に階段を置く */
export const STATION_COURSE: readonly Block[] = [
  { kind: "step", x: 2.4, ...STATION_SILL, bevel: STATION_SILL_BEVEL },
  ...stairs(STAIR.from, STAIR.count, STAIR.tread, STAIR.rise, STAIR.topWidth),
  { kind: "step", x: 9.0, ...STATION_SILL, bevel: STATION_SILL_BEVEL },
];

/** モードのコース。障害物の無いモードは空 */
export function courseFor(mode: Mode): readonly Block[] {
  if (mode === "station") return STATION_COURSE;
  return mode === "obstacle" ? OBSTACLE_COURSE : [];
}

/** 段の上の角を落とす大きさ。落とす深さは、すぐ外側にある面との高低差が上限。単位は m */
export function stepBevels(
  course: readonly Block[],
  block: Block,
): { left?: Block["bevel"]; right?: Block["bevel"] } {
  const { x, width, height, bevel } = block;
  if (block.kind !== "step" || !bevel || bevel.run <= 0 || bevel.drop <= 0) return {};

  const right = x + width;
  let leftHeight = 0;
  let rightHeight = 0;
  // 計算で置いた段の端は、丸め誤差があっても同じ位置として扱う
  const eps = 1e-9;
  for (const other of course) {
    if (other === block || other.kind !== "step") continue;
    const end = other.x + other.width;
    if (other.x < x - eps && end >= x - eps) leftHeight = Math.max(leftHeight, other.height);
    if (other.x <= right + eps && end > right + eps) {
      rightHeight = Math.max(rightHeight, other.height);
    }
  }

  const run = Math.min(bevel.run, width / 2);
  return {
    left:
      height > leftHeight ? { run, drop: Math.min(bevel.drop, height - leftHeight) } : undefined,
    right:
      height > rightHeight ? { run, drop: Math.min(bevel.drop, height - rightHeight) } : undefined,
  };
}

/** 段の断面。単位は m、左下から反時計回り */
export function stepOutline(course: readonly Block[], block: Block): [number, number][] {
  const { x, width, height } = block;
  const { left, right } = stepBevels(course, block);
  const x1 = x + width;
  const topLeft = x + (left?.run ?? 0);
  const topRight = x + (width - (right?.run ?? 0));
  const points: [number, number][] = [
    [x, 0],
    [x1, 0],
  ];
  if (right && height > right.drop) points.push([x1, height - right.drop]);
  points.push([topRight, height]);
  if (topLeft < topRight) points.push([topLeft, height]);
  if (left && height > left.drop) points.push([x, height - left.drop]);
  return points;
}

/** 断面（stepOutline）の、x（m）の真上の上の端の高さ */
function outlineTopAt(points: readonly [number, number][], x: number): number {
  let top = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % points.length]!;
    if (ax === bx || x < Math.min(ax, bx) || x > Math.max(ax, bx)) continue;
    top = Math.max(top, ay + ((by - ay) * (x - ax)) / (bx - ax));
  }
  return top;
}

/**
 * x（m）の真上の、固定した段の上の面の高さ。斜めに落とした角では斜面の高さを返す（当たり判定と同じ形）。
 * 段の無い所は地面（0）。動くハードルは入れない
 */
export function floorHeightAt(course: readonly Block[], x: number): number {
  let h = 0;
  for (const b of course) {
    if (b.kind !== "step" || x < b.x || x > b.x + b.width) continue;
    h = Math.max(h, outlineTopAt(stepOutline(course, b), x));
  }
  return h;
}

/** 画面に名前を出す障害物のまとまり。続いた段は1つの階段にする。x は真ん中、height はいちばん高い所（m） */
export interface Landmark {
  name: "ハードル" | "階段";
  x: number;
  height: number;
}

export function landmarks(course: readonly Block[]): Landmark[] {
  const out: Landmark[] = [];
  let run: { from: number; to: number; height: number } | undefined;
  const flush = () => {
    if (run) out.push({ name: "階段", x: (run.from + run.to) / 2, height: run.height });
    run = undefined;
  };
  for (const b of [...course].sort((a, c) => a.x - c.x)) {
    if (b.kind === "hurdle") {
      flush();
      out.push({ name: "ハードル", x: b.x + b.width / 2, height: b.height });
    } else if (run && Math.abs(b.x - run.to) < 1e-9) {
      run.to = b.x + b.width;
      run.height = Math.max(run.height, b.height);
    } else {
      flush();
      run = { from: b.x, to: b.x + b.width, height: b.height };
    }
  }
  flush();
  return out;
}
