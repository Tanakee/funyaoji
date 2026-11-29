// 背景の万国旗の柄。刷りの色（藍・土・らくだ色・面）と藍の網点だけで描く。紅は使わない
import type { FillPattern, Graphics } from "pixi.js";
import type { BACKDROP_COLORS } from "./backdrop.ts";

export const FLAG_WIDTH = 26;
export const FLAG_HEIGHT = 20;
/** 柄の数。綱に並べる旗は、この数を順に繰り返す */
export const FLAG_PATTERNS = 6;

/**
 * 旗の案。`?flags=a|b` で切り替える
 * - a：実在の国旗の形を、刷りの色で描く（日の丸、三色旗、十字、縞と星など）
 * - b：国旗ではない、町内会の三角旗
 */
export type FlagStyle = "a" | "b";

export function parseFlagStyle(search: string): FlagStyle {
  return new URLSearchParams(search).get("flags") === "b" ? "b" : "a";
}

type Palette = typeof BACKDROP_COLORS;

/** 旗の枠（左上の x, y と、中心の x）。柄の座標は、どれもこの枠の中に収める */
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

function boxAt(x: number, y: number): Box {
  return {
    left: x - FLAG_WIDTH / 2,
    right: x + FLAG_WIDTH / 2,
    top: y,
    bottom: y + FLAG_HEIGHT,
    cx: x,
    cy: y + FLAG_HEIGHT / 2,
  };
}

const rect = (g: Graphics, b: Box) => g.rect(b.left, b.top, FLAG_WIDTH, FLAG_HEIGHT);

type Draw = (g: Graphics, b: Box, c: Palette, dots: FillPattern) => void;

// (a) 実在の国旗の形。色は刷りの色に置き換え、形で国が分かるものだけを選ぶ
const NATIONAL: readonly Draw[] = [
  // 日の丸：白地に丸
  (g, b, c) => {
    rect(g, b).fill(c.face);
    g.circle(b.cx, b.cy, 6).fill(c.ink);
  },
  // 縦の三色旗
  (g, b, c) => {
    const third = FLAG_WIDTH / 3;
    g.rect(b.left, b.top, third, FLAG_HEIGHT).fill(c.ink);
    g.rect(b.left + third, b.top, third, FLAG_HEIGHT).fill(c.face);
    g.rect(b.left + 2 * third, b.top, third, FLAG_HEIGHT).fill(c.camel);
  },
  // 北欧の十字旗：十字が竿の側に寄る
  (g, b, c) => {
    rect(g, b).fill(c.ink);
    g.rect(b.left + 6, b.top, 5, FLAG_HEIGHT).fill(c.face);
    g.rect(b.left, b.cy - 2.5, FLAG_WIDTH, 5).fill(c.face);
  },
  // 横の三色旗
  (g, b, c) => {
    const third = FLAG_HEIGHT / 3;
    g.rect(b.left, b.top, FLAG_WIDTH, third).fill(c.camel);
    g.rect(b.left, b.top + third, FLAG_WIDTH, third).fill(c.face);
    g.rect(b.left, b.top + 2 * third, FLAG_WIDTH, third).fill(c.ink);
  },
  // 縞と星の旗：横縞の左上に藍の四角と星
  (g, b, c) => {
    const stripes = 7;
    const h = FLAG_HEIGHT / stripes;
    for (let i = 0; i < stripes; i++) {
      g.rect(b.left, b.top + i * h, FLAG_WIDTH, h).fill(i % 2 === 0 ? c.soil : c.face);
    }
    const cantonW = 12;
    const cantonH = h * 4;
    g.rect(b.left, b.top, cantonW, cantonH).fill(c.ink);
    for (const [col, row] of [
      [0, 0],
      [1, 0],
      [2, 0],
      [0.5, 1],
      [1.5, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ] as const) {
      g.circle(b.left + 2.2 + col * 3.8, b.top + 2.2 + row * 3.4, 0.95).fill(c.face);
    }
  },
  // 斜め十字と十字を重ねた旗（英国旗の形）
  (g, b, c) => {
    const k = 4.5;
    const m = (k * FLAG_HEIGHT) / FLAG_WIDTH;
    rect(g, b).fill(c.ink);
    g.poly([
      b.left,
      b.top,
      b.left + k,
      b.top,
      b.right,
      b.bottom - m,
      b.right,
      b.bottom,
      b.right - k,
      b.bottom,
      b.left,
      b.top + m,
    ]).fill(c.face);
    g.poly([
      b.right,
      b.top,
      b.right,
      b.top + m,
      b.left + k,
      b.bottom,
      b.left,
      b.bottom,
      b.left,
      b.bottom - m,
      b.right - k,
      b.top,
    ]).fill(c.face);
    g.rect(b.cx - 3, b.top, 6, FLAG_HEIGHT).fill(c.face);
    g.rect(b.left, b.cy - 3, FLAG_WIDTH, 6).fill(c.face);
    g.rect(b.cx - 1.5, b.top, 3, FLAG_HEIGHT).fill(c.soil);
    g.rect(b.left, b.cy - 1.5, FLAG_WIDTH, 3).fill(c.soil);
  },
];

// (b) 町内会の三角旗。上辺が綱に付き、先が下を向く。縦の縞は、紅白の幕の代わりの藍白
function pennant(b: Box): number[] {
  return [b.left, b.top, b.right, b.top, b.cx, b.bottom];
}

/** 三角旗の、x が lo〜hi の部分（上辺から三角の縁まで）の多角形 */
function pennantSlice(b: Box, lo: number, hi: number): number[] {
  const edge = (x: number) => b.top + FLAG_HEIGHT * (1 - Math.abs(x - b.cx) / (FLAG_WIDTH / 2));
  const points = [lo, b.top, hi, b.top, hi, edge(hi)];
  if (lo < b.cx && b.cx < hi) points.push(b.cx, b.bottom);
  points.push(lo, edge(lo));
  return points;
}

const PENNANTS: readonly Draw[] = [
  // 藍の無地
  (g, b, c) => {
    g.poly(pennant(b)).fill(c.ink);
  },
  // 藍と白の縦縞
  (g, b, c) => {
    g.poly(pennant(b)).fill(c.face);
    const stripes = 6;
    const w = FLAG_WIDTH / stripes;
    for (let i = 0; i < stripes; i += 2) {
      g.poly(pennantSlice(b, b.left + i * w, b.left + (i + 1) * w)).fill(c.ink);
    }
  },
  // らくだ色の無地
  (g, b, c) => {
    g.poly(pennant(b)).fill(c.camel);
  },
  // 白地に藍の網点
  (g, b, c, dots) => {
    g.poly(pennant(b)).fill(c.face);
    g.poly(pennant(b)).fill({ fill: dots, alpha: 1 });
  },
  // 土の無地
  (g, b, c) => {
    g.poly(pennant(b)).fill(c.soil);
  },
  // 藍と白の半分ずつ
  (g, b, c) => {
    g.poly(pennant(b)).fill(c.face);
    g.poly([b.left, b.top, b.cx, b.top, b.cx, b.bottom]).fill(c.ink);
  },
];

/** 旗の柄を、枠の左上を (x, y) にして描く */
export function drawFlag(
  g: Graphics,
  x: number,
  y: number,
  pattern: number,
  style: FlagStyle,
  palette: Palette,
  dots: FillPattern,
): void {
  const b = boxAt(x, y);
  if (style === "a") {
    NATIONAL[pattern](g, b, palette, dots);
    rect(g, b).stroke({ color: palette.ink, width: 1.5 });
  } else {
    PENNANTS[pattern](g, b, palette, dots);
    g.poly(pennant(b)).stroke({ color: palette.ink, width: 1.5, join: "round" });
  }
}
