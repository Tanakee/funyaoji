// 校庭の背景の動き。時刻と姿勢から計算し、描画は backdrop.ts に任せる
import { SEATS } from "../../shared/joints.ts";
import type { Pose } from "./body.ts";
import type { GameResult, Seats } from "./types.ts";

export type BackdropMotion = "off" | "low" | "high";

interface MotionLevel {
  crowd: { idle: number; cheer: number; dismay: number; dip: number; clap: number };
  wind: { base: number; gustAmp: number; flutter: number };
  dust: { count: number; limit: number; lifetime: number };
}

export const MOTION_LEVELS: Record<BackdropMotion, MotionLevel> = {
  off: {
    crowd: { idle: 0, cheer: 0, dismay: 0, dip: 0, clap: 0 },
    wind: { base: 0, gustAmp: 0, flutter: 0 },
    dust: { count: 0, limit: 0, lifetime: 0 },
  },
  low: {
    crowd: { idle: 0.012, cheer: 5, dismay: 0.03, dip: 1, clap: 2 },
    wind: { base: 0.05, gustAmp: 0.3, flutter: 0.05 },
    dust: { count: 2, limit: 12, lifetime: 0.55 },
  },
  high: {
    crowd: { idle: 0.021, cheer: 9, dismay: 0.05, dip: 1.8, clap: 3.5 },
    wind: { base: 0.09, gustAmp: 0.5, flutter: 0.09 },
    dust: { count: 4, limit: 24, lifetime: 0.75 },
  },
};

export function parseBackdropMotion(search: string): BackdropMotion {
  const value = new URLSearchParams(search).get("bgmotion");
  return value === "off" || value === "high" ? value : "low";
}

const TAU = 2 * Math.PI;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export type CrowdMood = "idle" | "cheer" | "dismay";
export type CrowdState = CrowdMood | "clap";
type Reaction = Exclude<CrowdState, "idle">;
type Outcome = GameResult["outcome"] | undefined;

const REACTION_DURATION: Record<Reaction, number> = { cheer: 3.5, dismay: 3, clap: 0.7 };

export class CrowdReaction {
  private outcome: Outcome;
  private occupied = 0;
  private reaction?: { state: Reaction; startMs: number };

  setSeats(seats: Seats, nowMs: number): void {
    // 席が空いていたかだけを覚え、reserved から joined に戻るときは拍手しない
    const next = SEATS.reduce(
      (bits, joint, i) => bits | (seats[joint].state.kind === "empty" ? 0 : 1 << i),
      0,
    );
    const joined = (next & ~this.occupied) !== 0;
    this.occupied = next;
    if (!joined) return;
    const { state } = this.sample(nowMs);
    if (state === "idle" || state === "clap") {
      this.reaction = { state: "clap", startMs: nowMs };
    }
  }

  update(outcome: Outcome, nowMs: number): void {
    if (outcome === undefined) {
      if (this.outcome !== undefined) this.reaction = undefined;
    } else if (this.outcome === undefined) {
      this.reaction = { state: outcome === "goal" ? "cheer" : "dismay", startMs: nowMs };
    }
    this.outcome = outcome;
  }

  sample(nowMs: number): { state: CrowdState; t: number; fade: number } {
    if (this.reaction) {
      const { state, startMs } = this.reaction;
      const t = (nowMs - startMs) / 1000;
      const remaining = REACTION_DURATION[state] - t;
      if (remaining > 0) return { state, t, fade: clamp01(remaining / 0.6) };
    }
    return { state: "idle", t: nowMs / 1000, fade: 1 };
  }
}

export function crowdPose(
  { state, t, fade }: ReturnType<CrowdReaction["sample"]>,
  group: number,
  level: MotionLevel["crowd"],
): { y: number; skew: number } {
  const phase = 0.06 * group;
  switch (state) {
    case "idle":
      return { y: 0, skew: level.idle * Math.sin((TAU * t) / (3.2 + 0.3 * group) + group) };
    case "cheer":
      return {
        y: -level.cheer * Math.abs(Math.sin((Math.PI * Math.max(0, t - phase)) / 0.42)) * fade,
        skew: 0,
      };
    case "dismay":
      return {
        y: level.dip * fade,
        skew: level.dismay * Math.sin((TAU * (t - phase)) / 0.9) * fade,
      };
    case "clap":
      return {
        y: -level.clap * Math.abs(Math.sin((Math.PI * Math.max(0, t - phase)) / 0.16)),
        skew: 0,
      };
  }
}

const GUST_RISE = 0.5;
const GUST_HOLD_END = GUST_RISE + 0.6;
const GUST_END = GUST_HOLD_END + 1.4;

function gustEnvelope(t: number): number {
  if (t < GUST_RISE) return clamp01(t / GUST_RISE);
  return clamp01((GUST_END - t) / (GUST_END - GUST_HOLD_END));
}

export class Wind {
  private readonly starts: number[] = [];
  private nextStart: number;

  private readonly random: () => number;

  constructor(random = Math.random) {
    this.random = random;
    this.nextStart = this.interval();
  }

  private interval(): number {
    return 5 + 5 * this.random();
  }

  advance(t: number, earliest = t): void {
    while (t >= this.nextStart) {
      this.starts.push(this.nextStart);
      this.nextStart += this.interval();
    }
    // 右端の旗に届くまで、前の突風も残す
    while (this.starts.length > 0 && this.starts[0] + GUST_END <= earliest) this.starts.shift();
  }

  gustAt(t: number): number {
    if (t >= this.nextStart) return gustEnvelope(t - this.nextStart);
    for (let i = this.starts.length - 1; i >= 0; i--) {
      const start = this.starts[i];
      if (t >= start) return gustEnvelope(t - start);
    }
    return 0;
  }
}

export function flagAngle(
  t: number,
  screenX: number,
  index: number,
  level: MotionLevel["wind"],
  wind: Wind,
): number {
  let hash = Math.imul(index ^ (index >>> 16), 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  const phase = (TAU * ((hash ^ (hash >>> 16)) >>> 0)) / 2 ** 32;
  return (
    level.base * Math.sin((TAU * t) / 2.6 + phase) +
    wind.gustAt(t - screenX / 900) *
      (level.gustAmp + level.flutter * Math.sin((TAU * t) / 0.32 + 3 * phase))
  );
}

type FootBox = { ox: number; oy: number; hw: number; hh: number };

export function footBottom({ x, y, rot }: Pose, foot: FootBox): { xM: number; yM: number } {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  let xM = x;
  let yM = Infinity;
  for (const dx of [-foot.hw, foot.hw]) {
    for (const dy of [-foot.hh, foot.hh]) {
      const localX = foot.ox + dx;
      const localY = foot.oy + dy;
      const worldY = y + localX * sin + localY * cos;
      if (worldY < yM) {
        yM = worldY;
        xM = x + localX * cos - localY * sin;
      }
    }
  }
  return { xM, yM };
}

export type Footfall = { xM: number; strength: number };

export class FootfallDetector {
  private armed = false;
  private previousY?: number;
  private cooldown = 0;

  update(xM: number, yM: number, dtSec: number): Footfall | undefined {
    const previousY = this.previousY;
    this.previousY = yM;
    this.cooldown = Math.max(0, this.cooldown - dtSec);
    if (yM > 0.06) this.armed = true;
    if (!this.armed || yM > 0.02) return;
    this.armed = false;
    if (this.cooldown > 0) return;
    this.cooldown = 0.2;
    const speed = dtSec > 0 && previousY !== undefined ? (previousY - yM) / dtSec : 0;
    return { xM, strength: Math.max(0.5, Math.min(1.2, 0.5 + speed / 2)) };
  }
}
