import { GOAL_M, SIT_MS, type PartMotion } from "./sim.ts";
import type { GameResult } from "./types.ts";

export const MOMENTS = {
  slowmo: {
    defaultStyle: "a",
    // 胴の前への速さで、ゴールまでの物理の時間を見積もり、windowS（秒）より短くなったら入る。
    // お手本は最後の一歩で 1.5 m/s ほどに突っ込むので、距離で入ると実時間で 0.2 秒ほどしか続かない
    styles: { a: { rate: 0.35, windowS: 0.15 }, b: { rate: 0.2, windowS: 0.08 } },
    minVx: 0.05,
    // 一歩の途中で速さが落ちても、ゴールまでスローを続けられる長さ。止まりかけたときは、ここで切る
    maxMs: 800,
  },
  zoom: { scale: 1.18, inMs: 350, outMs: 400 },
  impact: { stopMs: 120, speechMs: 500, endMs: 900, shakePx: 8, shakeMs: 250, shakeHz: 16 },
  sfx: {
    defaultStyle: "a",
    text: { fell: "ドテッ", sat: "ヘナヘナ…" },
    degrees: { fell: -8, sat: 6 },
    fontSize: 72,
    stroke: 8,
    startScale: 1.6,
    popMs: 140,
    overshoot: 1.6,
    staggerMs: 60,
    jumpPx: 16,
    gap: 14,
    offset: { x: 3, y: 2, alpha: 0.35 },
  },
  warning: {
    text: "ヨロ…",
    fontSize: 28,
    stroke: 4,
    width: 72,
    height: 8,
    gap: 12,
    degrees: 3,
    periodMs: 500,
    inMs: 120,
    outMs: 150,
  },
  tape: {
    sag: 8,
    outlineWidth: 13,
    width: 8,
    points: 8,
    gravity: 9.81,
    damping: 0.94,
    stepS: 1 / 120,
    iterations: 4,
    kickX: 0.85,
    kickY: 0.65,
    settleS: 1.5,
  },
  confetti: {
    rain: 90,
    burst: 30,
    lifeS: 3,
    width: 12,
    height: 7,
    border: 2,
    rainSpread: 185,
    rainSpeed: 210,
    burstSpeed: 430,
    burstSpread: 250,
    gravity: 520,
    drag: 0.65,
    sway: 55,
    flipSpeed: 9,
  },
} as const;

export type SlowmoStyle = keyof typeof MOMENTS.slowmo.styles | "off";
export type SfxStyle = "a" | "b" | "c";
export type ImpactOutcome = Extract<GameResult["outcome"], "fell" | "sat">;

export function parseSlowmoStyle(value: string | null): SlowmoStyle | undefined {
  return value === "a" || value === "b" || value === "off" ? value : undefined;
}

export function parseSfxStyle(value: string | null): SfxStyle | undefined {
  return value === "a" || value === "b" || value === "c" ? value : undefined;
}

const fraction = (elapsed: number, duration: number) =>
  Math.min(1, Math.max(0, elapsed / duration));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function sfxScale(elapsedMs: number): number {
  const { popMs, startScale, overshoot } = MOMENTS.sfx;
  const t = 1 - fraction(elapsedMs, popMs);
  return 1 + (startScale - 1) * t * t * (t - overshoot * (1 - t));
}

export interface MomentFrame {
  nowMs: number;
  zoom: number;
  goal: boolean;
  hitstop: boolean;
  impact?: {
    outcome: ImpactOutcome;
    sfxMs: number;
    shakePx: number;
    speech: boolean;
    end: boolean;
  };
  warning: { alpha: number; remaining: number; angle: number };
  moment?: "slowmo" | "goal" | "hitstop" | "sfx" | "sitWarning";
}

export class Moments {
  private slowmoAt: number | undefined;
  private zoomAt: number | undefined;
  private zoomOut: { at: number; scale: number } | undefined;
  private outcome: GameResult["outcome"] | undefined;
  private impactAt: number | undefined;
  private pausedMs = 0;
  private warningAlpha = 0;
  private warningRemaining = 1;

  private readonly slowmoStyle: SlowmoStyle;

  constructor(slowmoStyle: SlowmoStyle = MOMENTS.slowmo.defaultStyle) {
    this.slowmoStyle = slowmoStyle;
  }

  rate(nowMs: number, torso: Pick<PartMotion, "x" | "vx">): number {
    if (this.outcome || this.slowmoStyle === "off") return 1;
    const { rate, windowS } = MOMENTS.slowmo.styles[this.slowmoStyle];
    if (
      this.slowmoAt === undefined &&
      torso.vx > MOMENTS.slowmo.minVx &&
      (GOAL_M - torso.x) / torso.vx < windowS
    ) {
      this.zoomAt = this.slowmoAt = nowMs;
    }
    const slowing = this.slowing(nowMs);
    // ゴールせずにスローが切れたら（止まりかけた・下がった）、寄りを戻す。ゴールの前なので、実時間と見た目の時間は同じ
    if (!slowing && this.slowmoAt !== undefined && this.zoomOut === undefined) {
      this.zoomOut = { at: nowMs, scale: this.zoom(nowMs) };
    }
    return slowing ? rate : 1;
  }

  finish(outcome: GameResult["outcome"], nowMs: number): void {
    this.outcome = outcome;
    if (outcome !== "goal") {
      this.impactAt = nowMs;
      return;
    }
    // スローが切れて寄りを戻したあとのゴールは、ゴールの時から寄り直す
    if (this.zoomOut !== undefined) {
      this.zoomOut = undefined;
      this.zoomAt = nowMs;
    }
    this.zoomAt ??= nowMs;
  }

  cancelImpact(nowMs: number): void {
    if (this.impactAt === undefined) return;
    this.pausedMs = this.frozenMs(nowMs);
    this.impactAt = undefined;
    this.outcome = undefined;
  }

  visualTime(nowMs: number): number {
    return nowMs - this.frozenMs(nowMs);
  }

  showResult(nowMs: number): void {
    const visualNow = this.visualTime(nowMs);
    this.zoomOut ??= { at: visualNow, scale: this.zoom(visualNow) };
  }

  frame(nowMs: number, dtSec: number, sittingMs: number, running: boolean): MomentFrame {
    const visualNow = this.visualTime(nowMs);
    const { stopMs, speechMs, endMs, shakePx, shakeMs, shakeHz } = MOMENTS.impact;
    const elapsed = this.impactAt === undefined ? Infinity : nowMs - this.impactAt;
    const hitstop = elapsed < stopMs;
    const sfxMs = elapsed - stopMs;
    const outcome = this.outcome;
    const impact =
      outcome === "fell" || outcome === "sat"
        ? {
            outcome,
            sfxMs,
            // ヒットストップの間は揺らさない
            shakePx:
              sfxMs < 0
                ? 0
                : shakePx *
                  (1 - fraction(sfxMs, shakeMs)) *
                  Math.cos((2 * Math.PI * shakeHz * sfxMs) / 1000),
            speech: elapsed >= speechMs,
            end: elapsed >= endMs,
          }
        : undefined;

    const warning = MOMENTS.warning;
    if (!running) {
      this.warningAlpha = 0;
      this.warningRemaining = 1;
    } else if (sittingMs > 0) {
      this.warningAlpha = Math.min(1, this.warningAlpha + (dtSec * 1000) / warning.inMs);
      this.warningRemaining = 1 - fraction(sittingMs, SIT_MS);
    } else {
      this.warningAlpha = Math.max(0, this.warningAlpha - (dtSec * 1000) / warning.outMs);
    }
    const goal = outcome === "goal";
    return {
      nowMs: visualNow,
      zoom: this.zoom(visualNow),
      goal,
      hitstop,
      impact,
      warning: {
        alpha: this.warningAlpha,
        remaining: this.warningRemaining,
        angle: warning.degrees * Math.sin((2 * Math.PI * visualNow) / warning.periodMs),
      },
      moment: goal
        ? "goal"
        : impact
          ? hitstop
            ? "hitstop"
            : "sfx"
          : running && this.slowing(nowMs)
            ? "slowmo"
            : this.warningAlpha > 0
              ? "sitWarning"
              : undefined,
    };
  }

  private slowing(nowMs: number): boolean {
    return (
      this.outcome === undefined &&
      this.slowmoAt !== undefined &&
      nowMs - this.slowmoAt < MOMENTS.slowmo.maxMs
    );
  }

  private frozenMs(nowMs: number): number {
    return (
      this.pausedMs +
      (this.impactAt === undefined ? 0 : Math.min(MOMENTS.impact.stopMs, nowMs - this.impactAt))
    );
  }

  private zoom(nowMs: number): number {
    const { scale, inMs, outMs } = MOMENTS.zoom;
    if (this.zoomOut) {
      return 1 + (this.zoomOut.scale - 1) * (1 - easeOut(fraction(nowMs - this.zoomOut.at, outMs)));
    }
    return this.zoomAt === undefined
      ? 1
      : 1 + (scale - 1) * easeOut(fraction(nowMs - this.zoomAt, inMs));
  }
}
