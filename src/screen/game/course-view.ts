// 障害物（course.ts）の絵と札。決まりは docs/screens.md の「障害物」。
// 絵の高さは当たり判定と同じにし、奥行きは画面の手前（地面の側）にだけ付ける（おじさんが絵をすり抜けて見えないように）。
// 段は setCourse のときに1回描く。ハードルは物理で倒れるので、毎フレーム、いまの位置と傾きで描き直す
import { Container, Graphics, type Text } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import {
  hurdleOrigin,
  hurdleParts,
  landmarks,
  STAIR,
  stepBevels,
  type Block,
  type HurdlePart,
  type HurdlePose,
} from "./course.ts";

/** 部位と同じく cm で描いて 0.01 倍にする */
const CM = 100;

export const COURSE_ART = {
  /** 地面の白線と同じ傾き。手前に来るほど右にずれる */
  lean: 0.3,
  /** マットの奥行き（m）。手前に付ける */
  matDepthM: 0.2,
  /** マット1枚の横の長さ（m）。段の長さを、これに近い枚数で割る */
  matLengthM: 1.0,
  /** 角材の長さ（m）。トラックを横切って手前に伸ばす */
  beamDepthM: 0.45,
  /** ハードルの支柱と台の、奥行きの厚み（m）。角材の奥と手前の端に1本ずつ立てる */
  legDepthM: 0.03,
  beamStripes: 5,
  /** 札の中心の、地面の線からの深さ（px、1280×720 のとき）。距離の数字（30〜58px）と角材の手前の端より下に置く */
  signDepthPx: 86,
  signFontSize: 16,
  /** ハードルが倒れたときに、ハードルの上に出す擬音 */
  knock: {
    text: "カラン！",
    fontSize: 26,
    /** ハードルの根元からの右と上へのずれ（px、1280×720 のとき）。歩く脚にかからない所に出す */
    rightPx: 60,
    risePx: 90,
    /** 出してから消えるまで（ミリ秒）。始めの popMs で大きい所から縮み、終わりの fadeMs で消える */
    showMs: 900,
    popMs: 120,
    fadeMs: 300,
    degrees: -10,
  },
  /** 網点の間隔と点の半径（cm）。1280×720 で 1cm が約 1.4px なので、背景の網点（8px）に近くなる */
  dotPitch: 5.5,
  dotRadius: 1.1,
  /** 影の網点の不透明度 */
  shadowAlpha: 0.45,
  /** 高さに対して影が右に伸びる割合 */
  shadowReach: 0.9,
} as const;

const OUTLINE = { width: 0.7, color: BACKDROP_COLORS.ink, alignment: 0.5 } as const;

type Label = (text: string, size: number, color: number, bold?: boolean) => Text;

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * 凸の多角形（[x, y, ...]）の中に、藍の網点を打つ。点は斜めの格子（背景の網点と同じ並び）に置き、全体で同じ格子を使う。
 * FillPattern の塗りは、焼かずに描く Graphics では点が出なかったので、点を1つずつ描く。描き直すのは setCourse のときだけ
 */
function dots(g: Graphics, poly: readonly number[], alpha: number): void {
  const xs = poly.filter((_, i) => i % 2 === 0);
  const ys = poly.filter((_, i) => i % 2 === 1);
  const inside = (x: number, y: number) => {
    let sign = 0;
    for (let i = 0; i < xs.length; i++) {
      const j = (i + 1) % xs.length;
      const cross = (xs[j]! - xs[i]!) * (y - ys[i]!) - (ys[j]! - ys[i]!) * (x - xs[i]!);
      if (cross === 0) continue;
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) return false;
    }
    return true;
  };
  const p = COURSE_ART.dotPitch;
  let any = false;
  for (let row = Math.floor(Math.min(...ys) / (p / 2)); row * (p / 2) <= Math.max(...ys); row++) {
    const y = row * (p / 2);
    const shift = row % 2 === 0 ? 0 : p / 2;
    for (let col = Math.floor(Math.min(...xs) / p) - 1; col * p <= Math.max(...xs); col++) {
      const x = col * p + shift;
      if (!inside(x, y)) continue;
      g.circle(x, y, COURSE_ART.dotRadius);
      any = true;
    }
  }
  if (any) g.fill({ color: BACKDROP_COLORS.ink, alpha });
}

/** 続いた段を、マットを重ねた山にする。下から k 枚目の層は、高さが k 枚分以上の段の上にかかる。単位は cm */
export function matStacks(course: readonly Block[]): Box[] {
  const steps = course.filter((b) => b.kind === "step").sort((a, b) => a.x - b.x);
  const runs: Block[][] = [];
  for (const b of steps) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last && Math.abs(b.x - (last.x + last.width)) < 1e-9) run.push(b);
    else runs.push([b]);
  }
  const mats: Box[] = [];
  for (const run of runs) {
    const layers = Math.round(Math.max(...run.map((b) => b.height)) / STAIR.rise);
    for (let k = 1; k <= layers; k++) {
      const covered = run.filter((b) => b.height >= k * STAIR.rise - 1e-9);
      const from = Math.min(...covered.map((b) => b.x));
      const to = Math.max(...covered.map((b) => b.x + b.width));
      const count = Math.max(1, Math.round((to - from) / COURSE_ART.matLengthM));
      const length = (to - from) / count;
      for (let i = 0; i < count; i++) {
        mats.push({
          x0: (from + i * length) * CM,
          x1: (from + (i + 1) * length) * CM,
          y0: (k - 1) * STAIR.rise * CM,
          y1: k * STAIR.rise * CM,
        });
      }
    }
  }
  return mats;
}

/** 段と上の角が重なる所だけ、マットの角も同じだけ落とす。単位は cm */
export function matOutline(course: readonly Block[], { x0, x1, y0, y1 }: Box): Point[] {
  const matches = (a: number, cm: number) => Math.abs(a - cm / CM) < 1e-9;
  const steps = course.filter((b) => b.kind === "step" && matches(b.height, y1));
  const leftStep = steps.find((b) => matches(b.x, x0));
  const rightStep = steps.find((b) => matches(b.x + b.width, x1));
  const left = leftStep && stepBevels(course, leftStep).left;
  const right = rightStep && stepBevels(course, rightStep).right;
  const corners: Point[] = [
    [x0, y0],
    [x1, y0],
  ];
  if (right) corners.push([x1, y1 - right.drop * CM]);
  corners.push([x1 - (right?.run ?? 0) * CM, y1], [x0 + (left?.run ?? 0) * CM, y1]);
  if (left) corners.push([x0, y1 - left.drop * CM]);
  return corners;
}

function drawMat(g: Graphics, box: Box, corners: readonly Point[]): void {
  const { face, inkSoft } = BACKDROP_COLORS;
  const [dx, dy] = depthOffset(COURSE_ART.matDepthM * CM);
  const inset = 1.4;
  for (const [i, [ax, ay]] of corners.entries()) {
    const [bx, by] = corners[(i + 1) % corners.length]!;
    if ((by - ay) * dx - (bx - ax) * dy >= 0) continue;
    const side = [ax, ay, bx, by, bx + dx, by + dy, ax + dx, ay + dy];
    g.poly(side).fill(ax === bx ? inkSoft : face);
    if (ax !== bx) dots(g, side, 0.6);
    if (ay === by) {
      g.moveTo(bx + inset, by - inset * 0.5)
        .lineTo(bx + dx + inset, by + dy + inset)
        .lineTo(ax + dx - inset, ay + dy + inset)
        .lineTo(ax - inset, ay - inset * 0.5)
        .stroke({ width: 0.9, color: face });
    }
    g.poly(side).stroke(OUTLINE);
  }
  const front = corners.flatMap(([x, y]) => [x + dx, y + dy]);
  g.poly(front).fill(inkSoft);
  const height = box.y1 - box.y0;
  for (const t of [0.25, 0.75]) {
    const cx = box.x0 + dx + (box.x1 - box.x0) * t;
    g.rect(cx - 3, box.y0 + dy + height * 0.3, 6, height * 0.4).fill(face);
  }
  g.poly(front).stroke(OUTLINE);
}

type Point = readonly [number, number];

/** 奥行き d（cm）の手前へのずれ */
const depthOffset = (d: number): Point => [d * COURSE_ART.lean, -d];

/** 部品（箱）の四隅を、体の位置と傾きで置く。単位は cm、反時計回り */
function partCorners(part: HurdlePart, pose: HurdlePose): Point[] {
  const cos = Math.cos(pose.rot);
  const sin = Math.sin(pose.rot);
  return (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([sx, sy]) => {
    const lx = part.ox + sx * part.hw;
    const ly = part.oy + sy * part.hh;
    return [(pose.x + lx * cos - ly * sin) * CM, (pose.y + lx * sin + ly * cos) * CM];
  });
}

interface PrismStyle {
  side: number;
  cap: number;
  /** 横の面を、奥行きに沿ってこの数に割り、1つおきに藍で塗る（刷りの縞） */
  stripes?: number;
  /** 手前の端の面を描かない（あとで drawCap で描く） */
  skipCap?: boolean;
}

/** 断面を奥行き d だけ手前にずらした、手前の端の面を描く */
function drawCap(g: Graphics, corners: readonly Point[], d: number, color: number): void {
  const [vx, vy] = depthOffset(d);
  g.poly(corners.flatMap((p) => [p[0] + vx, p[1] + vy]))
    .fill(color)
    .stroke(OUTLINE);
}

/**
 * 断面（凸の多角形、反時計回り）を、奥行き d0〜d1 に伸ばした柱を描く。
 * 手前から見える横の面を描き、最後に手前の端の面を描く。傾いても同じ描き方で描ける
 */
function drawPrism(
  g: Graphics,
  corners: readonly Point[],
  d0: number,
  d1: number,
  style: PrismStyle,
) {
  const [vx, vy] = depthOffset(1);
  const at = (p: Point, d: number): number[] => [p[0] + vx * d, p[1] + vy * d];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    // 外向きの法線が、手前へのずれと逆を向く面だけが見える
    const nx = b[1] - a[1];
    const ny = -(b[0] - a[0]);
    if (nx * vx + ny * vy >= 0) continue;
    const face = [...at(a, d0), ...at(b, d0), ...at(b, d1), ...at(a, d1)];
    g.poly(face).fill(style.side);
    const n = style.stripes ?? 0;
    for (let k = 0; k < n; k += 2) {
      const s0 = d0 + ((d1 - d0) * k) / n;
      const s1 = d0 + ((d1 - d0) * (k + 1)) / n;
      g.poly([...at(a, s0), ...at(b, s0), ...at(b, s1), ...at(a, s1)]).fill(BACKDROP_COLORS.ink);
    }
    // 左を向いた面は影の側なので、網点を重ねる
    if (n > 0 && nx < -0.5 * Math.hypot(nx, ny)) dots(g, face, 0.5);
    g.poly(face).stroke(OUTLINE);
  }
  if (!style.skipCap) drawCap(g, corners, d1, style.cap);
}

/** ハードルの絵。上の横木は刷りの縞の角材、支柱と台は角材の奥と手前の端に1組ずつ立てる */
function drawHurdle(g: Graphics, b: Block, pose: HurdlePose): void {
  const { face, ink, inkSoft, soil } = BACKDROP_COLORS;
  const parts = hurdleParts(b);
  const depth = COURSE_ART.beamDepthM * CM;
  const leg = COURSE_ART.legDepthM * CM;
  const corners = parts.map((p) => partCorners(p, pose));
  // 地面の影。いまの横の範囲の右に落とす
  const xs = corners.flat().map((p) => p[0]);
  const ys = corners.flat().map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const spread = Math.max(...ys) * 0.5;
  const [dx, dy] = depthOffset(depth);
  dots(g, [x0, 0, x1 + spread, 0, x1 + spread + dx, dy, x0 + dx, dy], COURSE_ART.shadowAlpha);
  const legs = (d0: number, d1: number) => {
    for (const [i, part] of parts.entries()) {
      if (part.name === "post") drawPrism(g, corners[i]!, d0, d1, { side: face, cap: inkSoft });
      if (part.name === "base") drawPrism(g, corners[i]!, d0, d1, { side: inkSoft, cap: ink });
    }
  };
  legs(0, leg);
  const bar = parts.findIndex((p) => p.name === "bar");
  drawPrism(g, corners[bar]!, 0, depth, {
    side: face,
    cap: soil,
    stripes: COURSE_ART.beamStripes,
    skipCap: true,
  });
  // 手前の支柱と台は横木の横の面より手前、横木の木口より奥にあるので、その間に描く
  legs(depth - leg, depth);
  drawCap(g, corners[bar]!, depth, soil);
}

/** 地面に落とす、網点の薄い影。障害物の奥行きの右に置く */
function drawShadow(g: Graphics, box: Box, depth: number): void {
  const [dx, dy] = depthOffset(depth);
  const s = (box.y1 - box.y0) * COURSE_ART.shadowReach;
  dots(g, [box.x1, 0, box.x1 + s, 0, box.x1 + s + dx, dy, box.x1 + dx, dy], COURSE_ART.shadowAlpha);
}

export interface CourseView {
  /** 世界（m、上が +y）に置く障害物の絵（段） */
  art: Graphics;
  /** 世界に置くハードルの絵。毎フレーム setHurdles で描き直す */
  hurdles: Graphics;
  /** 画面の座標で置く札。地面の線より下（トラックの上）に出す */
  signs: Container;
  /** 画面の座標で置く、ハードルが倒れたときの擬音 */
  pops: Container;
  setCourse(course: readonly Block[]): void;
  /** ハードルを、いまの位置と傾き（SimState の hurdles。コースの hurdle の順）で描く */
  setHurdles(poses: readonly HurdlePose[] | undefined): void;
  layout(frame: { screenX: (m: number) => number; groundY: number; ui: number }): void;
  rebuildTexts(): void;
}

export function createCourseView(label: Label): CourseView {
  const art = new Graphics();
  art.scale.set(1 / CM);
  const hurdles = new Graphics();
  hurdles.scale.set(1 / CM);
  const signs = new Container();
  const pops = new Container();
  let marks: ReturnType<typeof landmarks> = [];
  let hurdleBlocks: Block[] = [];
  /** ハードルごとの、倒れたのを見た時刻と、そのときの位置。立っているものは undefined */
  let knocks: ({ atMs: number; x: number; text: Text } | undefined)[] = [];
  let lastPoses: readonly HurdlePose[] = [];

  function clearKnocks(): void {
    for (const k of knocks) k?.text.destroy();
    knocks = [];
  }

  function watchKnocks(poses: readonly HurdlePose[]): void {
    for (const [i, pose] of poses.entries()) {
      if (!pose.knocked || knocks[i]) continue;
      const { text: value, fontSize } = COURSE_ART.knock;
      const text = label(value, fontSize, BACKDROP_COLORS.ink, true);
      text.anchor.set(0.5);
      text.angle = COURSE_ART.knock.degrees;
      pops.addChild(text);
      knocks[i] = { atMs: performance.now(), x: pose.x, text };
    }
  }
  /** いま描いているハードルの位置と傾き。変わらないフレームは描き直さない */
  let drawnKey = "";

  function drawHurdles(poses: readonly HurdlePose[]): void {
    const key = poses
      .map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.rot.toFixed(3)}`)
      .join(";");
    if (key === drawnKey) return;
    drawnKey = key;
    hurdles.clear();
    for (const [i, b] of hurdleBlocks.entries()) {
      const pose = poses[i];
      if (pose) drawHurdle(hurdles, b, pose);
    }
  }

  function buildSigns(): void {
    for (const child of signs.removeChildren()) child.destroy({ children: true });
    for (const mark of marks) {
      const sign = new Container();
      const text = label(mark.name, COURSE_ART.signFontSize, BACKDROP_COLORS.ink, true);
      text.anchor.set(0.5);
      const w = text.width + 14;
      const h = text.height + 4;
      const paper = new Graphics()
        .roundRect(-w / 2 + 3, -h / 2 + 3, w, h, 4)
        .fill({ color: BACKDROP_COLORS.ink, alpha: 0.25 })
        .roundRect(-w / 2, -h / 2, w, h, 4)
        .fill(BACKDROP_COLORS.face)
        .stroke({ width: 2, color: BACKDROP_COLORS.ink });
      sign.addChild(paper, text);
      signs.addChild(sign);
    }
  }

  return {
    art,
    hurdles,
    signs,
    pops,
    setCourse(course) {
      art.clear();
      // ハードルは、物理の最初の位置（立てた所）で描いておく。走り出すと setHurdles が描き直す
      hurdleBlocks = course.filter((b) => b.kind === "hurdle");
      clearKnocks();
      lastPoses = [];
      drawnKey = "-";
      drawHurdles(hurdleBlocks.map((b) => ({ ...hurdleOrigin(b), rot: 0, knocked: false })));
      const mats = matStacks(course);
      for (const mat of mats) if (mat.y0 === 0) drawShadow(art, mat, COURSE_ART.matDepthM * CM);
      // 下の層から描き、上の層の横と手前の面で、下の層の上の面を隠す
      for (const mat of mats) drawMat(art, mat, matOutline(course, mat));
      marks = landmarks(course);
      buildSigns();
    },
    layout({ screenX, groundY, ui }) {
      const { showMs, popMs, fadeMs, rightPx, risePx } = COURSE_ART.knock;
      const now = performance.now();
      for (const [i, k] of knocks.entries()) {
        if (!k) continue;
        const age = now - k.atMs;
        k.text.visible = age < showMs;
        if (!k.text.visible) continue;
        const pop = 1 + 0.6 * Math.max(0, 1 - age / popMs);
        k.text.scale.set(ui * pop);
        k.text.alpha = Math.min(1, (showMs - age) / fadeMs);
        const x = lastPoses[i]?.x ?? k.x;
        k.text.position.set(screenX(x) + rightPx * ui, groundY - risePx * ui);
      }
      const depth = COURSE_ART.signDepthPx * ui;
      for (const [i, mark] of marks.entries()) {
        const sign = signs.children[i];
        if (!sign) continue;
        sign.scale.set(ui);
        sign.position.set(screenX(mark.x) + depth * COURSE_ART.lean, groundY + depth);
      }
    },
    setHurdles(poses) {
      if (!poses) return;
      lastPoses = poses;
      watchKnocks(poses);
      drawHurdles(poses);
    },
    rebuildTexts: buildSigns,
  };
}
