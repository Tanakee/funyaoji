import type { Mode } from "../../shared/messages.ts";
import { TORSO_SIZE } from "./body.ts";

export type SupportStyle = "a" | "b" | "c";
export type SupportState = "attached" | "none" | "cut";

export const DEFAULT_SUPPORT_STYLE: SupportStyle = "a";

export function parseSupportStyle(value: string | null): SupportStyle | undefined {
  return value === "a" || value === "b" || value === "c" ? value : undefined;
}

export function hasSupport(mode: Mode): boolean {
  return mode !== "hard";
}

const ink = 0x1f3a68;
const paper = 0xfbf8f0;

export const SUPPORT = {
  ink,
  paper,
  // 頭と後ろ髪に重ならないよう、背中側の肩に付ける
  shoulder: { x: -0.19, y: TORSO_SIZE.hh - 0.05 },
  styles: {
    a: { color: ink, width: 3, alpha: 0.95, ringR: 5.5 },
    b: { color: 0x3f5275, width: 2.4, alpha: 0.85, ringR: 4.5, dash: 12, gap: 7 },
    c: { color: paper, width: 3, alpha: 1, ringR: 5.5, outlineWidth: 6, outlineAlpha: 0.95 },
  },
  ringStroke: 2,
  // 上の端の x。画面の中央からの px（1280×720）。左手の2本と右手の2本のあいだにし、4人の手と糸に重ねない
  topOffsetX: -92,
  topY: -8,
  show: { durationS: 0.5, overshoot: 1.4 },
  hideS: 0.3,
  cut: {
    snapAt: 0.6,
    recoilY: -20,
    recoilS: 0.25,
    points: 8,
    stepS: 1 / 120,
    iterations: 4,
    gravity: 1500,
    damping: 0.98,
    snapVx: -60,
    snapVy: -180,
    shoulderVx: 40,
    lifeS: 1.6,
    fadeS: 0.4,
    text: "プツン！",
    fontSize: 34,
    textStroke: 6,
    // 糸に重ねない
    textOffsetX: -52,
    textAngleDeg: -8,
    textScale: 1.4,
    popS: 0.12,
    textLifeS: 1.3,
  },
  sweat: {
    max: 8,
    intervalS: [0.4, 1],
    count: [2, 3],
    lifeS: 0.7,
    speed: [160, 260],
    gravity: 700,
    // 頭の絵は物理の頭より大きい
    offsetR: 1.9,
    anglesDeg: { back: [100, 160], front: [20, 70] },
    lengthR: 1,
    fadeFraction: 0.35,
    artLength: 8,
    artStroke: 1.5,
  },
} as const;

type Point = { x: number; y: number };
type RopePoint = Point & { prevX: number; prevY: number; length: number };

export function createFallingString(snap: Point, shoulder: Point): RopePoint[] {
  const { points, stepS, snapVx, snapVy, shoulderVx } = SUPPORT.cut;
  const dx = shoulder.x - snap.x;
  const dy = shoulder.y - snap.y;
  const length = Math.hypot(dx, dy) / (points - 1);
  return Array.from({ length: points }, (_, i) => {
    const t = i / (points - 1);
    const x = snap.x + t * dx;
    const y = snap.y + t * dy;
    return {
      x,
      y,
      prevX: x - (snapVx * (1 - t) + shoulderVx * t) * stepS,
      prevY: y - snapVy * (1 - t) * stepS,
      length: i === 0 ? 0 : length,
    };
  });
}

/** dtS は固定の刻みで渡す。両端とも留めていないので、長さのずれを半分ずつ戻す */
export function stepFallingString(previous: readonly RopePoint[], dtS: number): RopePoint[] {
  const { damping, gravity, iterations } = SUPPORT.cut;
  const points = previous.map((point) => ({ ...point }));
  for (const p of points) {
    const { x, y } = p;
    p.x += (x - p.prevX) * damping;
    p.y += (y - p.prevY) * damping + gravity * dtS ** 2;
    p.prevX = x;
    p.prevY = y;
  }
  for (let pass = 0; pass < iterations; pass++) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance === 0) continue;
      const correction = (1 - b.length / distance) * 0.5;
      a.x += dx * correction;
      a.y += dy * correction;
      b.x -= dx * correction;
      b.y -= dy * correction;
    }
  }
  return points;
}

type Head = Point & { r: number };
type SweatDrop = Point & { vx: number; vy: number; ageS: number; angle: number };

function sample([min, max]: readonly [number, number], rng: () => number): number {
  return min + (max - min) * rng();
}

export class SweatDrops {
  private readonly live: SweatDrop[] = [];
  private readonly pool: SweatDrop[] = Array.from({ length: SUPPORT.sweat.max }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    ageS: 0,
    angle: 0,
  }));
  private untilSpawnS: number | undefined;

  get drops(): readonly Readonly<SweatDrop>[] {
    return this.live;
  }

  update(dtS: number, active: boolean, head: Head, rng = Math.random): void {
    const { gravity, lifeS, intervalS, count } = SUPPORT.sweat;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const drop = this.live[i]!;
      drop.ageS += dtS;
      if (drop.ageS >= lifeS) {
        const last = this.live.pop()!;
        if (i < this.live.length) this.live[i] = last;
        this.pool.push(drop);
        continue;
      }
      drop.x += drop.vx * dtS;
      drop.y += drop.vy * dtS + 0.5 * gravity * dtS ** 2;
      drop.vy += gravity * dtS;
      drop.angle = Math.atan2(drop.vy, drop.vx);
    }
    if (!active) {
      this.untilSpawnS = undefined;
      return;
    }

    this.untilSpawnS ??= sample(intervalS, rng);
    this.untilSpawnS -= dtS;
    if (this.untilSpawnS > 0) return;
    this.untilSpawnS += sample(intervalS, rng);
    const n = count[0] + Math.floor((count[1] - count[0] + 1) * rng());
    for (let i = 0; i < n && this.pool.length > 0; i++) this.spawn(head, rng);
  }

  private spawn(head: Head, rng: () => number): void {
    const { anglesDeg, offsetR, speed } = SUPPORT.sweat;
    const angle = (-sample(rng() < 0.5 ? anglesDeg.back : anglesDeg.front, rng) * Math.PI) / 180;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const velocity = sample(speed, rng);
    const drop = this.pool.pop()!;
    drop.x = head.x + dx * head.r * offsetR;
    drop.y = head.y + dy * head.r * offsetR;
    drop.vx = dx * velocity;
    drop.vy = dy * velocity;
    drop.ageS = 0;
    drop.angle = angle;
    this.live.push(drop);
  }
}
