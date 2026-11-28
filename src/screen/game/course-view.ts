// 障害物（course.ts）の絵と札。決まりは docs/screens.md の「障害物」。
// 絵の高さは当たり判定と同じにし、奥行きは画面の手前（地面の側）にだけ付ける（おじさんが絵をすり抜けて見えないように）
import { Container, Graphics, type Text } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import { landmarks, STAIR, type Block } from "./course.ts";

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
  beamStripes: 5,
  /** 札の中心の、地面の線からの深さ（px、1280×720 のとき）。距離の数字（30〜58px）と角材の手前の端より下に置く */
  signDepthPx: 86,
  signFontSize: 16,
  /** 網点の間隔と点の半径（cm）。1280×720 で 1cm が約 1.4px なので、背景の網点（8px）に近くなる */
  dotPitch: 5.5,
  dotRadius: 1.1,
} as const;

const OUTLINE = { width: 0.7, color: BACKDROP_COLORS.ink, alignment: 0.5 } as const;

type Label = (text: string, size: number, color: number, bold?: boolean) => Text;

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** 箱を、横（x0〜x1）・高さ（y0〜y1）の面と、手前への奥行き（d）で描く。単位は cm、上が +y */
function boxFaces({ x0, x1, y0, y1 }: Box, d: number) {
  const dx = d * COURSE_ART.lean;
  const dy = -d;
  return {
    top: [x0, y1, x1, y1, x1 + dx, y1 + dy, x0 + dx, y1 + dy],
    left: [x0, y0, x0, y1, x0 + dx, y1 + dy, x0 + dx, y0 + dy],
    front: { x: x0 + dx, y: y0 + dy, w: x1 - x0, h: y1 - y0 },
    dx,
    dy,
  };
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

function drawMat(g: Graphics, box: Box): void {
  const { face, inkSoft } = BACKDROP_COLORS;
  const { top, left, front, dx, dy } = boxFaces(box, COURSE_ART.matDepthM * CM);
  g.poly(top).fill(face);
  dots(g, top, 0.6);
  const inset = 1.4;
  g.moveTo(box.x0 + inset, box.y1 - inset * 0.5)
    .lineTo(box.x0 + dx + inset, box.y1 + dy + inset)
    .lineTo(box.x1 + dx - inset, box.y1 + dy + inset)
    .lineTo(box.x1 - inset, box.y1 - inset * 0.5)
    .stroke({ width: 0.9, color: face });
  g.poly(top).stroke(OUTLINE);
  g.poly(left).fill(inkSoft).stroke(OUTLINE);
  g.rect(front.x, front.y, front.w, front.h).fill(inkSoft);
  for (const t of [0.25, 0.75]) {
    const cx = front.x + front.w * t;
    g.rect(cx - 3, front.y + front.h * 0.3, 6, front.h * 0.4).fill(face);
  }
  g.rect(front.x, front.y, front.w, front.h).stroke(OUTLINE);
}

/** ハードルの絵（角材） */
function drawBeam(g: Graphics, b: Block): void {
  const { face, ink, soil } = BACKDROP_COLORS;
  const box = { x0: b.x * CM, x1: (b.x + b.width) * CM, y0: 0, y1: b.height * CM };
  const depth = COURSE_ART.beamDepthM * CM;
  const { top, left, front } = boxFaces(box, depth);
  g.poly(left).fill(face);
  g.poly(top).fill(face);
  const { x0, x1, y0, y1 } = box;
  const at = (x: number, y: number, d: number) => [x + d * COURSE_ART.lean, y - d];
  const n = COURSE_ART.beamStripes;
  for (let i = 0; i < n; i += 2) {
    const d0 = (depth * i) / n;
    const d1 = (depth * (i + 1)) / n;
    g.poly([...at(x0, y1, d0), ...at(x1, y1, d0), ...at(x1, y1, d1), ...at(x0, y1, d1)]).fill(ink);
    g.poly([...at(x0, y0, d0), ...at(x0, y1, d0), ...at(x0, y1, d1), ...at(x0, y0, d1)]).fill(ink);
  }
  // 横の面は影の側なので、網点を重ねる
  dots(g, left, 0.5);
  g.poly(left).stroke(OUTLINE);
  g.poly(top).stroke(OUTLINE);
  g.rect(front.x, front.y, front.w, front.h).fill(soil).stroke(OUTLINE);
}

/** 地面に落とす、網点の薄い影。障害物の奥行きの右に置く */
function drawShadow(g: Graphics, box: Box, depth: number): void {
  const { dx, dy } = boxFaces(box, depth);
  const s = (box.y1 - box.y0) * 0.9;
  dots(g, [box.x1, 0, box.x1 + s, 0, box.x1 + s + dx, dy, box.x1 + dx, dy], 0.45);
}

export interface CourseView {
  /** 世界（m、上が +y）に置く障害物の絵 */
  art: Graphics;
  /** 画面の座標で置く札。地面の線より下（トラックの上）に出す */
  signs: Container;
  setCourse(course: readonly Block[]): void;
  layout(frame: { screenX: (m: number) => number; groundY: number; ui: number }): void;
  rebuildTexts(): void;
}

export function createCourseView(label: Label): CourseView {
  const art = new Graphics();
  art.scale.set(1 / CM);
  const signs = new Container();
  let marks: ReturnType<typeof landmarks> = [];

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
    signs,
    setCourse(course) {
      art.clear();
      for (const b of course) {
        if (b.kind !== "hurdle") continue;
        const box = { x0: b.x * CM, x1: (b.x + b.width) * CM, y0: 0, y1: b.height * CM };
        drawShadow(art, box, COURSE_ART.beamDepthM * CM);
      }
      const mats = matStacks(course);
      for (const mat of mats) if (mat.y0 === 0) drawShadow(art, mat, COURSE_ART.matDepthM * CM);
      // 下の層から描き、上の層の横と手前の面で、下の層の上の面を隠す
      for (const mat of mats) drawMat(art, mat);
      for (const b of course) if (b.kind === "hurdle") drawBeam(art, b);
      marks = landmarks(course);
      buildSigns();
    },
    layout({ screenX, groundY, ui }) {
      const depth = COURSE_ART.signDepthPx * ui;
      for (const [i, mark] of marks.entries()) {
        const sign = signs.children[i];
        if (!sign) continue;
        sign.scale.set(ui);
        sign.position.set(screenX(mark.x) + depth * COURSE_ART.lean, groundY + depth);
      }
    },
    rebuildTexts: buildSigns,
  };
}
