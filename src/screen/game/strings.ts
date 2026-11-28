// 糸の見た目の値。決まりは docs/screens.md の「糸」
import type { Joint } from "../../shared/messages.ts";

/** これより小さい入力の変化（約1.8度）は、置いたままのスマホの揺れとみなして光らせない */
export const TILT_GLOW_THRESHOLD = 0.02;
export const TILT_GLOW_HOLD_SEC = 0.25;
export const TILT_GLOW_FADE_SEC = 0.3;

const GLOW_DURATION_SEC = TILT_GLOW_HOLD_SEC + TILT_GLOW_FADE_SEC;

/**
 * 関節ごとの光り方（0〜1）。傾きが変わっている間は 1 で、止まると消える。
 * value が undefined（参加していない席）なら 0 にして、前の値を忘れる。参加して最初の値では光らせない
 */
export class TiltGlow {
  private readonly samples = new Map<Joint, { reference: number; elapsedSec: number }>();

  update(joint: Joint, value: number | undefined, dtSec: number): number {
    if (value === undefined) {
      this.samples.delete(joint);
      return 0;
    }
    const sample = this.samples.get(joint);
    if (!sample) {
      this.samples.set(joint, { reference: value, elapsedSec: GLOW_DURATION_SEC });
      return 0;
    }
    // 差がしきい値と等しいときの丸め誤差を吸収する
    if (Math.abs(value - sample.reference) + Number.EPSILON >= TILT_GLOW_THRESHOLD) {
      sample.reference = value;
      sample.elapsedSec = 0;
      return 1;
    }
    sample.elapsedSec = Math.min(GLOW_DURATION_SEC, sample.elapsedSec + dtSec);
    if (sample.elapsedSec <= TILT_GLOW_HOLD_SEC) return 1;
    return (GLOW_DURATION_SEC - sample.elapsedSec) / TILT_GLOW_FADE_SEC;
  }
}

export type StringStyle = "a" | "b" | "c";

export const DEFAULT_STRING_STYLE: StringStyle = "b";
export const STRING_STYLES = {
  a: { baseAlpha: 0.45, glowAlpha: 0.5 },
  b: { baseAlpha: 0.4, glowAlpha: 0.6 },
  c: { baseAlpha: 0.5, glowAlpha: 0.5 },
} satisfies Record<StringStyle, { baseAlpha: number; glowAlpha: number }>;

export function parseStringStyle(value: string | null): StringStyle | undefined {
  return value === "a" || value === "b" || value === "c" ? value : undefined;
}

export interface HandPull {
  amount: number;
  pulled: boolean;
}

/** 入力がこれ以上で「引いた」絵に替え、これ以下で戻す。境界の近くで絵が行き来しないよう、2つに分ける */
const PULL_ENTER = 0.55;
const PULL_RELEASE = 0.45;

/** 持ち上げの量（amount）は入力へなめらかに寄せる。pulled は、引いた絵を出すか */
export function handPull(previous: HandPull, input: number, dtSec: number): HandPull {
  const target = Math.min(1, Math.max(0, input));
  return {
    amount: previous.amount + (target - previous.amount) * (1 - Math.exp(-12 * dtSec)),
    pulled: previous.pulled ? target > PULL_RELEASE : target >= PULL_ENTER,
  };
}

type Point = { x: number; y: number };

export function quadraticBezierPoint(
  start: Point,
  control: Point,
  end: Point,
  u: number,
  out: Point = { x: 0, y: 0 },
): Point {
  const startWeight = (1 - u) ** 2;
  const controlWeight = 2 * (1 - u) * u;
  const endWeight = u ** 2;
  out.x = startWeight * start.x + controlWeight * control.x + endWeight * end.x;
  out.y = startWeight * start.y + controlWeight * control.y + endWeight * end.y;
  return out;
}

export function mixRgb(from: number, to: number, ratio: number): number {
  const channel = (shift: number) => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * ratio);
  };
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}
