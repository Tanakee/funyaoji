// AI の影（docs/game.md の「ひとりで遊ぶ」）。記録を走り始める前に1回だけ再生し、物理の刻みごとの姿勢を持っておく。
// 走っている間は、この列を引くだけで、物理を2つ同時に動かさない。DOM にも Node にも依存しない
import type { Mode } from "../../../shared/messages.ts";
import { PART_NAMES, STEP_S, type PartName, type Pose } from "../body.ts";
import { modeSimOptions, SIM_MODES, type SimMode } from "../modes.ts";
import { Sim, type SimOptions } from "../sim.ts";
import { RecordPlayback } from "./playback.ts";
import type { InputRecord } from "./record.ts";

/** 1つの姿勢の値の数（x・y・rot）×部位 */
const STRIDE = PART_NAMES.length * 3;

/** 影の走りの、物理の刻みごとの姿勢と距離。刻み 0 はスタートの姿勢 */
export class GhostTrack {
  /** 最後の刻み。これより先は、最後の姿勢のまま */
  readonly lastStep: number;
  /** ゴールした刻み。ゴールしなかったら undefined */
  readonly goalStep: number | undefined;
  /** ゴールのタイム（ms）。ゴールしなかったら undefined */
  readonly goalTimeMs: number | undefined;
  private readonly poses: Float32Array;
  private readonly distances: Float32Array;

  constructor(
    poses: Float32Array,
    distances: Float32Array,
    goal: { step: number; timeMs: number } | undefined,
  ) {
    this.poses = poses;
    this.distances = distances;
    this.lastStep = distances.length - 1;
    this.goalStep = goal?.step;
    this.goalTimeMs = goal?.timeMs;
  }

  /** step の刻みのあとの姿勢を out に書く */
  poseAt(step: number, out: Record<PartName, Pose>): Record<PartName, Pose> {
    // 毎フレーム呼ぶので、新しいオブジェクトを作らない
    const base = this.clamp(step) * STRIDE;
    for (let i = 0; i < PART_NAMES.length; i++) {
      const pose = (out[PART_NAMES[i]] ??= { x: 0, y: 0, rot: 0 });
      pose.x = this.poses[base + i * 3];
      pose.y = this.poses[base + i * 3 + 1];
      pose.rot = this.poses[base + i * 3 + 2];
    }
    return out;
  }

  distanceAt(step: number): number {
    return this.distances[this.clamp(step)];
  }

  private clamp(step: number): number {
    return Math.min(this.lastStep, Math.max(0, Math.floor(step)));
  }
}

/** 少しずつ作るときに、一度に進める刻みの数 */
const STEPS_PER_YIELD = 24;

/**
 * 記録を新しい Sim で1刻みずつ再生して、影の走りを作る。initPhysics() を待ってから呼ぶ。
 * 見本の再生（PlaybackClock）と同じに、刻み k には記録の inputsAt(k) を渡す。ゴールか転倒で止める。
 * STEPS_PER_YIELD 刻みごとに止まるので、ロビーの間に少しずつ進められる
 */
export function* ghostTrackSteps(
  record: InputRecord,
  options: SimOptions = {},
  stepS = STEP_S,
): Generator<void, GhostTrack> {
  const playback = new RecordPlayback(record, stepS);
  const sim = new Sim({ ...options, stepS });
  const poses = new Float32Array((playback.steps + 1) * STRIDE);
  const distances = new Float32Array(playback.steps + 1);
  let count = 0;
  const write = () => {
    const state = sim.state();
    PART_NAMES.forEach((name, i) => {
      const pose = state.poses[name];
      poses[count * STRIDE + i * 3] = pose.x;
      poses[count * STRIDE + i * 3 + 1] = pose.y;
      poses[count * STRIDE + i * 3 + 2] = pose.rot;
    });
    distances[count] = Math.max(0, state.distanceM);
    count++;
    return state;
  };
  try {
    sim.start();
    write();
    let goal: { step: number; timeMs: number } | undefined;
    // 記録が尽きたら、そこで止める（見本と違い、最後の入力のまま進めない）
    for (let step = 0; step < playback.steps; step++) {
      if (step > 0 && step % STEPS_PER_YIELD === 0) yield;
      const inputs = playback.inputsAt(step)!;
      if (sim.advance(inputs, stepS) === 0) break;
      const state = write();
      if (state.status === "ended") {
        if (state.result?.outcome === "goal") {
          goal = { step: count - 1, timeMs: state.result.timeMs };
        }
        break;
      }
    }
    return new GhostTrack(poses.slice(0, count * STRIDE), distances.slice(0, count), goal);
  } finally {
    sim.free();
  }
}

/** 影の走りを、途中で止めずに作る */
export function buildGhostTrack(
  record: InputRecord,
  options: SimOptions = {},
  stepS = STEP_S,
): GhostTrack {
  const steps = ghostTrackSteps(record, options, stepS);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** モードごとの影の走り（ghostTracks） */
export interface GhostTracks {
  /** 影の走り。まだできていなければ、ここで最後まで作る。記録の無いモードは undefined */
  track(mode: Mode): GhostTrack | undefined;
  /**
   * budgetMs の間だけ作り進める。できあがったか、記録の無いモードなら true。
   * ロビーで札を入れている間に呼び、カウントダウンに入るときに止まらないようにする
   */
  prepare(mode: Mode, budgetMs: number): boolean;
}

/**
 * モードごとの影の走りを1回だけ作り、覚えておく。
 * 記録があるのは、モードの一覧（modes.ts）にあるモードだけ（theory.test.ts）
 */
export function ghostTracks(
  records: (mode: Mode) => InputRecord | undefined,
  now: () => number = () => performance.now(),
): GhostTracks {
  const tracks = new Map<Mode, GhostTrack>();
  const building = new Map<Mode, Generator<void, GhostTrack>>();
  // 作り終えたら true。budget を使い切ったら false
  const advance = (mode: Mode, until: number): boolean => {
    if (tracks.has(mode)) return true;
    const record = records(mode);
    if (!record || !(SIM_MODES as Mode[]).includes(mode)) return true;
    let steps = building.get(mode);
    if (!steps) {
      steps = ghostTrackSteps(record, modeSimOptions(mode as SimMode));
      building.set(mode, steps);
    }
    for (;;) {
      const next = steps.next();
      if (next.done) {
        tracks.set(mode, next.value);
        building.delete(mode);
        return true;
      }
      if (now() >= until) return false;
    }
  };
  return {
    track(mode) {
      advance(mode, Infinity);
      return tracks.get(mode);
    },
    prepare(mode, budgetMs) {
      return advance(mode, now() + budgetMs);
    },
  };
}
