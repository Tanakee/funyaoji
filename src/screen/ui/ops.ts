import type { Latency } from "../../net/client.ts";
import type { Joint } from "../../shared/messages.ts";

/** 直近10回の片道遅延の中央値（ms） */
export const LATENCY_MS = { warn: 150, bad: 300 };
/** 続けて返事が来なかった ping の数 */
export const UNRESPONSIVE_MISSES = 2;
/** 直近1秒の tilt の受信数 */
export const TILTS_PER_SECOND = { warn: 25, bad: 10 };
/** 最後に tilt を受け取ってからの時間（ms） */
export const TILT_AGE_MS = { warn: 500, bad: 2_000 };
/** 直近10秒で抜けたシーケンス番号の数 */
export const RECENT_GAPS = { warn: 1, bad: 30 };
/** 直近1秒に描画したフレーム数 */
export const FPS = { warn: 50, bad: 30 };
export const LATENCY_HISTORY_SIZE = 30;
const LATENCY_SAMPLE_MS = 950;
const TILT_WINDOW_MS = 1_000;
const GAP_WINDOW_MS = 10_000;

export const OpsLevel = { Normal: 0, Warn: 1, Bad: 2 } as const;
export type OpsLevel = (typeof OpsLevel)[keyof typeof OpsLevel];

export function lowLevel(value: number, limits: { warn: number; bad: number }): OpsLevel {
  if (value < limits.bad) return OpsLevel.Bad;
  return value < limits.warn ? OpsLevel.Warn : OpsLevel.Normal;
}

function highLevel(value: number, limits: { warn: number; bad: number }): OpsLevel {
  if (value >= limits.bad) return OpsLevel.Bad;
  return value >= limits.warn ? OpsLevel.Warn : OpsLevel.Normal;
}

interface JointStats {
  tilts: number[];
  lastTiltAt?: number;
  lastSeq?: number;
  gaps: { at: number; count: number }[];
  totalGaps: number;
  lastLatencyAt: number;
  latencyHistory: number[];
}

export class OpsStats {
  private readonly joints = new Map<Joint, JointStats>();

  private stats(joint: Joint): JointStats {
    const previous = this.joints.get(joint);
    if (previous) return previous;
    const stats: JointStats = {
      tilts: [],
      gaps: [],
      totalGaps: 0,
      lastLatencyAt: -Infinity,
      latencyHistory: [],
    };
    this.joints.set(joint, stats);
    return stats;
  }

  recordTilt(joint: Joint, seq: number, now: number): void {
    const stats = this.stats(joint);
    if (stats.lastSeq !== undefined && seq > stats.lastSeq + 1) {
      const count = seq - stats.lastSeq - 1;
      stats.gaps.push({ at: now, count });
      stats.totalGaps += count;
    }
    stats.lastSeq = seq;
    stats.lastTiltAt = now;
    stats.tilts.push(now);
    this.expire(stats, now);
  }

  recordLatency(joint: Joint, latest: number, now: number): void {
    const stats = this.stats(joint);
    // pong や room でも遅延が届くので、ping の間隔に合わせて間引く
    if (now - stats.lastLatencyAt < LATENCY_SAMPLE_MS) return;
    stats.lastLatencyAt = now;
    stats.latencyHistory.push(latest);
    if (stats.latencyHistory.length > LATENCY_HISTORY_SIZE) stats.latencyHistory.shift();
  }

  reset(joint?: Joint): void {
    if (joint === undefined) this.joints.clear();
    else this.joints.delete(joint);
  }

  private expire(stats: JointStats, now: number): void {
    while (stats.tilts.length && stats.tilts[0] <= now - TILT_WINDOW_MS) stats.tilts.shift();
    while (stats.gaps.length && stats.gaps[0].at <= now - GAP_WINDOW_MS) stats.gaps.shift();
  }

  read(joint: Joint, now: number) {
    const stats = this.joints.get(joint);
    if (stats) this.expire(stats, now);
    return {
      tiltsPerSecond: stats?.tilts.length ?? 0,
      ageMs: stats?.lastTiltAt === undefined ? undefined : now - stats.lastTiltAt,
      totalGaps: stats?.totalGaps ?? 0,
      recentGaps: stats?.gaps.reduce((sum, gap) => sum + gap.count, 0) ?? 0,
      latencyHistory: stats?.latencyHistory ?? [],
    };
  }
}

export type PhoneStatus = "connected" | "waiting" | "empty";

export function jointLevels(
  phone: PhoneStatus,
  latency: Latency | undefined,
  { tiltsPerSecond, ageMs, recentGaps }: ReturnType<OpsStats["read"]>,
) {
  const level = (value: OpsLevel) => (phone === "connected" ? value : OpsLevel.Normal);
  return {
    phone: phone === "waiting" ? OpsLevel.Bad : OpsLevel.Normal,
    latency: level(
      (latency?.missed ?? 0) >= UNRESPONSIVE_MISSES
        ? OpsLevel.Bad
        : highLevel(latency?.median ?? 0, LATENCY_MS),
    ),
    rate: level(lowLevel(tiltsPerSecond, TILTS_PER_SECOND)),
    age: level(highLevel(ageMs ?? 0, TILT_AGE_MS)),
    gaps: level(highLevel(recentGaps, RECENT_GAPS)),
  };
}
