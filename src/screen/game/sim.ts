// 物理演算とゲームのルール（距離・ゴール・転倒・座り込み）。DOM にも PixiJS にも依存しない
// 入力は関節ごとの 0〜1。1 ステップずつ進め、いまの姿勢は state() で読む
import RAPIER from "@dimforge/rapier2d-compat";
import { JOINTS, type Joint } from "../../shared/messages.ts";
import {
  BODY_MASS,
  GROUND_TOUCH_M,
  HARD_MOTOR,
  INITIAL_POSES,
  JOINT_SPECS,
  MOTOR,
  NEUTRAL_INPUTS,
  PART_NAMES,
  PART_SHAPES,
  STEP_S,
  TORSO_ASSIST,
  TORSO_SIZE,
  type PartName,
  type Pose,
} from "./body.ts";
import {
  HURDLE_FORM,
  type Block,
  type HurdlePart,
  type HurdlePose,
  floorHeightAt,
  hurdleOrigin,
  hurdleParts,
  stepOutline,
} from "./course.ts";
import { BALL, ballLaunch, type BallPose, type BallThrow } from "./ball.ts";
import type { GameResult, JointInputs } from "./types.ts";

export const GOAL_M = 10;
/**
 * 胴の中心がこの高さ（m）より低い状態が SIT_MS 続いたら、座り込んだとみなし、転倒と同じに終える（docs/game.md）。
 * 立っていると約1.3m、歩いていても1.2m より下がらない。ひざを深く曲げて座り込むと0.9m 以下になり、そこからは立ち上がれない
 */
export const SIT_HEIGHT_M = 1.0;
export const SIT_MS = 3_000;

const GRAVITY = 9.81;
// 脚を振ると足の角が直立時より約 0.1 m 下まで届くので、地面に着かないよう余裕を取る
const PRACTICE_LIFT_M = 0.2;
// 吊った脚は、足の重みで少し傾いた所に約4秒で落ち着く。先に進めておき、練習の始めに動かしていない脚が揺れないようにする
const PRACTICE_SETTLE_S = 5;
// 体は地面と玉にだけ当たる。左右の脚は互いにすり抜ける。障害物（倒れるハードルも）は地面と同じ組にする。
// 玉（野次が投げる）は地面と体に当たり、玉どうしはすり抜ける。玉が無ければ、組の決まりは物理を変えない
const GROUP_GROUND = (0x0001 << 16) | 0xffff;
const GROUP_BALL = (0x0004 << 16) | 0x0003;
/** ハードルがこの角度（rad）より傾いたら、倒れたとみなす。倒れ切る少し前（地面に当たる音の時刻）にする */
const HURDLE_KNOCKED_RAD = 1.1;
const GROUP_BODY = (0x0002 << 16) | 0x0005;

export type RunStatus = "ready" | "running" | "ended";

/** 描画が読む、いまの姿勢と進み具合。物理エンジンの型を含まない */
export interface SimState {
  poses: Record<PartName, Pose>;
  distanceM: number;
  elapsedMs: number;
  status: RunStatus;
  /** status が ended のときだけある */
  result: GameResult | undefined;
  /**
   * コースのハードルの、いまの位置と傾き。コースの hurdle の順。
   * ハードルの無いコースでは入れない（物理の指紋が、この形をそのまま読むため。scripts/rl/env.ts）
   */
  hurdles?: HurdlePose[];
  /**
   * 野次が投げた玉の、いまの位置と傾き。古い順。
   * 玉が無いときは入れない（物理の指紋が、この形をそのまま読むため。scripts/rl/env.ts）
   */
  balls?: BallPose[];
}

/** 部位の位置・傾きと、速度・回る速さ（rad/s） */
export interface PartMotion extends Pose {
  vx: number;
  vy: number;
  w: number;
}

/** 関節の角度と回る速さ。子の部位の傾き − 親の部位の傾き（rad）。範囲は body.ts の range の向きのまま */
export interface JointMotion {
  angle: number;
  speed: number;
}

/**
 * 強化学習の観測に使う、物理の状態（docs/ml.md の「観測に要る値を読む」）。読むだけで、物理は変えない。
 * 物理エンジンの型を含まない
 */
export interface SimReadout {
  parts: Record<PartName, PartMotion>;
  joints: Record<Joint, JointMotion>;
  /** 足の裏の低い方の角が、地面から FOOT_CONTACT_M 以内にあるか */
  footContact: { right: boolean; left: boolean };
  /** 胴の中心が SIT_HEIGHT_M より低くなってからの時間（ミリ秒）。低くなければ 0 */
  sittingMs: number;
  distanceM: number;
  elapsedMs: number;
  status: RunStatus;
}

export interface SimOptions {
  /** 物理の1ステップ（秒）。既定は STEP_S。ゲームは既定のまま使う。強化学習で刻みの影響を測るときだけ変える */
  stepS?: number;
  /** 胴を空中に留め、関節だけを動かす。タイムと終了判定は進めない */
  practice?: boolean;
  /** ハードモード。胴を起こす補助をかけず、関節のモーターを HARD_MOTOR にする（docs/game.md の「ハードモード」）。既定は false */
  hard?: boolean;
  /** コースに置く障害物（course.ts）。既定は無し（平らな地面だけ） */
  course?: readonly Block[];
}

/** 足が地面に着いているとみなす高さ（m） */
export const FOOT_CONTACT_M = 0.03;

let initialized: Promise<void> | undefined;
/** Rapier の WASM を読み込む。Sim を作る前に1回待つ（何度呼んでもよい） */
export function initPhysics(): Promise<void> {
  initialized ??= RAPIER.init();
  return initialized;
}

const clamp01 = (u: number) => (Number.isFinite(u) ? Math.min(1, Math.max(0, u)) : 0);

/** -π〜π に折り返す */
function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

/** すねの姿勢から、足の裏の低い方の角の高さを出す */
function footBottom(shin: Pose): number {
  const foot = PART_SHAPES.rightShin.find((s) => s.tag === "foot");
  if (!foot || foot.kind !== "box") return Infinity;
  const cos = Math.cos(shin.rot);
  const sin = Math.sin(shin.rot);
  let low = Infinity;
  for (const sx of [-1, 1]) {
    const x = foot.ox + sx * foot.hw;
    const y = foot.oy - foot.hh;
    low = Math.min(low, shin.y + x * sin + y * cos);
  }
  return low;
}

/**
 * 胴の四隅か頭が、その真下の面（地面か障害物の上）に触れているか。floorAt は x の真下の面の高さ。
 * 障害物の無いコースでは、面の高さはどこでも 0
 */
function touchesGround(torso: Pose, floorAt: (x: number) => number): boolean {
  const { hw, hh, headR } = TORSO_SIZE;
  const cos = Math.cos(torso.rot);
  const sin = Math.sin(torso.rot);
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const x = torso.x + sx * hw * cos - sy * hh * sin;
      const y = torso.y + sx * hw * sin + sy * hh * cos;
      if (y < floorAt(x) + GROUND_TOUCH_M) return true;
    }
  }
  const headX = torso.x - (hh + headR) * sin;
  const headBottom = torso.y + (hh + headR) * cos - headR;
  return headBottom < floorAt(headX) + GROUND_TOUCH_M;
}

/** 部品（箱）を、体の位置と傾きで置いたときの、横の範囲と上の端 */
function partSpan(part: HurdlePart, pose: Pose): { x0: number; x1: number; top: number } {
  const cos = Math.cos(pose.rot);
  const sin = Math.sin(pose.rot);
  let x0 = Infinity;
  let x1 = -Infinity;
  let top = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const lx = part.ox + sx * part.hw;
      const ly = part.oy + sy * part.hh;
      const x = pose.x + lx * cos - ly * sin;
      const y = pose.y + lx * sin + ly * cos;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      top = Math.max(top, y);
    }
  }
  return { x0, x1, top };
}

export class Sim {
  private readonly world: RAPIER.World;
  private readonly bodies = {} as Record<PartName, RAPIER.RigidBody>;
  private readonly motors = {} as Record<Joint, RAPIER.RevoluteImpulseJoint>;
  private steps = 0;
  private pending = 0;
  private status: RunStatus = "ready";
  private result: GameResult | undefined;

  /** 胴が SIT_HEIGHT_M より低くなった時刻。低くなければ undefined */
  private sittingSinceMs: number | undefined;
  private readonly stepS: number;
  private readonly practice: boolean;
  private readonly hard: boolean;
  private readonly motor: typeof MOTOR;
  private readonly course: readonly Block[];
  /** コースのハードルの体と部品。倒れたかは knocked に覚える */
  private readonly hurdles: { body: RAPIER.RigidBody; parts: HurdlePart[]; knocked: boolean }[] =
    [];
  /** 野次が投げた玉。古い順。bornMs は投げた時刻（物理の時間） */
  private readonly balls: { id: number; body: RAPIER.RigidBody; bornMs: number }[] = [];
  private nextBallId = 0;

  constructor(options: SimOptions = {}) {
    this.stepS = options.stepS ?? STEP_S;
    this.practice = options.practice ?? false;
    this.hard = options.hard ?? false;
    this.motor = this.hard ? HARD_MOTOR : MOTOR;
    this.course = options.course ?? [];
    const world = new RAPIER.World({ x: 0, y: -GRAVITY });
    world.timestep = this.stepS;
    this.world = world;

    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(500, 0.5).setFriction(1).setCollisionGroups(GROUP_GROUND),
      ground,
    );
    // 障害物は地面と同じ組（体とだけ当たる）。無いコースでは何も足さず、物理は今までと同じ。
    // 段は固定し、ハードルは物理で動く体にする（蹴ると倒れる。docs/game.md の「障害物モード」）
    for (const b of this.course) {
      if (b.kind === "hurdle") {
        const origin = hurdleOrigin(b);
        const body = world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic().setTranslation(origin.x, origin.y),
        );
        const parts = hurdleParts(b);
        for (const part of parts) {
          world.createCollider(
            RAPIER.ColliderDesc.cuboid(part.hw, part.hh)
              .setTranslation(part.ox, part.oy)
              .setDensity(HURDLE_FORM.density)
              .setFriction(HURDLE_FORM.friction)
              .setCollisionGroups(GROUP_GROUND),
            body,
          );
        }
        this.hurdles.push({ body, parts, knocked: false });
        continue;
      }
      const points = new Float32Array(stepOutline(this.course, b).flat());
      const collider = RAPIER.ColliderDesc.convexHull(points);
      if (!collider) throw new Error(`x=${b.x} m の段の当たり判定を作れない`);
      world.createCollider(collider.setFriction(1).setCollisionGroups(GROUP_GROUND));
    }

    for (const name of PART_NAMES) {
      const pose = INITIAL_POSES[name];
      const bodyDesc =
        this.practice && name === "torso"
          ? RAPIER.RigidBodyDesc.fixed()
          : RAPIER.RigidBodyDesc.dynamic();
      const y = this.practice ? pose.y + PRACTICE_LIFT_M : pose.y;
      const body = world.createRigidBody(bodyDesc.setTranslation(pose.x, y));
      for (const s of PART_SHAPES[name]) {
        const desc =
          s.kind === "box" ? RAPIER.ColliderDesc.cuboid(s.hw, s.hh) : RAPIER.ColliderDesc.ball(s.r);
        world.createCollider(
          desc
            .setTranslation(s.ox, s.oy)
            .setDensity(s.density)
            .setFriction(s.friction)
            .setCollisionGroups(GROUP_BODY),
          body,
        );
      }
      this.bodies[name] = body;
    }

    for (const joint of JOINTS) {
      const spec = JOINT_SPECS[joint];
      const j = world.createImpulseJoint(
        RAPIER.JointData.revolute(spec.parentAnchor, spec.childAnchor),
        this.bodies[spec.parent],
        this.bodies[spec.child],
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      j.setLimits(Math.min(...spec.range), Math.max(...spec.range));
      this.motors[joint] = j;
    }
    if (this.practice) {
      for (let i = 0; i < PRACTICE_SETTLE_S / this.stepS; i++) this.step(NEUTRAL_INPUTS);
    }
  }

  /** 物理演算とタイムを進め始める。練習以外で ready のときだけ効く */
  start(): void {
    if (!this.practice && this.status === "ready") this.status = "running";
  }

  /**
   * 実時間 dtSec 秒ぶん進める。物理は固定の 1 ステップ（STEP_S）ずつ進め、
   * 余りは次に回すので、フレームレートが違っても物理は変わらない
   */
  advance(inputs: JointInputs, dtSec: number): number {
    if (!this.practice && this.status !== "running") return 0;
    let steps = 0;
    this.pending += dtSec;
    while (this.pending >= this.stepS && (this.practice || this.status === "running")) {
      this.step(inputs);
      this.pending -= this.stepS;
      steps++;
    }
    return steps;
  }

  private step(inputs: JointInputs): void {
    for (const body of Object.values(this.bodies)) {
      body.resetForces(true);
      body.resetTorques(true);
    }
    for (const joint of JOINTS) {
      const [lo, hi] = JOINT_SPECS[joint].range;
      const target = lo + (hi - lo) * clamp01(inputs[joint]);
      const motor = this.motors[joint];
      motor.configureMotorPosition(target, this.motor.stiffness, this.motor.damping);
      motor.setMotorMaxForce(this.motor.maxForceBodyWeights * BODY_MASS * GRAVITY);
    }
    if (!this.practice && !this.hard) this.assistTorso();

    this.world.step();
    if (this.practice) return;
    this.steps++;
    this.dropOldBalls();
    for (const h of this.hurdles) {
      if (!h.knocked && Math.abs(wrapAngle(h.body.rotation())) > HURDLE_KNOCKED_RAD) {
        h.knocked = true;
      }
    }

    const { poses, distanceM, elapsedMs } = this.readPose();
    // 座り込みは、胴の真下の面からの高さで見る（階段の上でも平らな所と同じに判定する）
    const torsoHeight = poses.torso.y - floorHeightAt(this.course, poses.torso.x);
    if (torsoHeight >= SIT_HEIGHT_M) this.sittingSinceMs = undefined;
    else this.sittingSinceMs ??= elapsedMs;
    const sat = this.sittingSinceMs !== undefined && elapsedMs - this.sittingSinceMs >= SIT_MS;
    if (distanceM >= GOAL_M) {
      this.end({ outcome: "goal", distanceM, timeMs: Math.round(elapsedMs) });
    } else if (touchesGround(poses.torso, (x) => this.floorAt(x)) || sat) {
      this.end({ outcome: "fell", distanceM });
    }
  }

  /**
   * 野次の玉を、おじさんに向けて投げる（docs/game.md の「玉入れの玉」）。走っているときだけ投げ、投げたら true。
   * 画面の外から、throwSpec の向きと狙いで胴のあたりへ飛ばす。BALL.maxBalls を超えたら、古い玉から消す
   */
  throwBall(throwSpec: BallThrow): boolean {
    if (this.practice || this.status !== "running") return false;
    const t = this.bodies.torso.translation();
    const launch = ballLaunch({ x: t.x, y: t.y }, throwSpec, GRAVITY);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(launch.x, launch.y)
        .setLinvel(launch.vx, launch.vy)
        .setCcdEnabled(true),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL.radiusM)
        .setDensity(BALL.massKg / (Math.PI * BALL.radiusM ** 2))
        .setFriction(BALL.friction)
        .setRestitution(BALL.restitution)
        .setCollisionGroups(GROUP_BALL),
      body,
    );
    this.balls.push({ id: this.nextBallId++, body, bornMs: this.steps * this.stepS * 1000 });
    while (this.balls.length > BALL.maxBalls) this.removeBall(0);
    return true;
  }

  /** 投げてから BALL.lifetimeMs たった玉を消す */
  private dropOldBalls(): void {
    const nowMs = this.steps * this.stepS * 1000;
    while (this.balls.length > 0 && nowMs - this.balls[0]!.bornMs >= BALL.lifetimeMs) {
      this.removeBall(0);
    }
  }

  private removeBall(index: number): void {
    const [ball] = this.balls.splice(index, 1);
    if (ball) this.world.removeRigidBody(ball.body);
  }

  /**
   * x の真上の面の高さ。固定した段と、いまの位置のハードル（倒れていれば地面に残った横木と台）の上のうち高い方。
   * ハードルの無いコースでは floorHeightAt と同じ
   */
  private floorAt(x: number): number {
    let h = floorHeightAt(this.course, x);
    for (const hurdle of this.hurdles) {
      const t = hurdle.body.translation();
      const pose = { x: t.x, y: t.y, rot: hurdle.body.rotation() };
      for (const part of hurdle.parts) {
        const span = partSpan(part, pose);
        if (x >= span.x0 && x <= span.x1 && span.top > h) h = span.top;
      }
    }
    return h;
  }

  /**
   * 胴を起こす補助。強い補助をそのままかけると 1 ステップの間に行き過ぎて振動するので、
   * 1 ステップ先の角度を見込んで力を弱める形（安定な PD 制御）にする
   */
  private assistTorso(): void {
    const torso = this.bodies.torso;
    const weight = BODY_MASS * GRAVITY;
    const kp = TORSO_ASSIST * weight * 0.5;
    const kd = TORSO_ASSIST * weight * 0.08;
    const inertia = Math.max(1e-6, torso.principalInertia());
    const w = torso.angvel();
    const torque =
      -(kp * (torso.rotation() + this.stepS * w) + kd * w) /
      (1 + (this.stepS * (kd + kp * this.stepS)) / inertia);
    torso.addTorque(torque, true);
  }

  private end(result: GameResult): void {
    this.status = "ended";
    this.result = result;
  }

  private readPose() {
    const poses = {} as Record<PartName, Pose>;
    for (const name of PART_NAMES) {
      const t = this.bodies[name].translation();
      poses[name] = { x: t.x, y: t.y, rot: this.bodies[name].rotation() };
    }
    return {
      poses,
      distanceM: poses.torso.x,
      elapsedMs: this.steps * this.stepS * 1000,
    };
  }

  state(): SimState {
    const hurdles = this.hurdles.map(({ body, knocked }) => {
      const t = body.translation();
      return { x: t.x, y: t.y, rot: body.rotation(), knocked };
    });
    const balls = this.balls.map(({ id, body }) => {
      const t = body.translation();
      return { id, x: t.x, y: t.y, rot: body.rotation() };
    });
    return {
      ...this.readPose(),
      status: this.status,
      result: this.result,
      ...(hurdles.length > 0 ? { hurdles } : {}),
      ...(balls.length > 0 ? { balls } : {}),
    };
  }

  /** 強化学習の観測に使う値を読む。物理は変えない */
  readout(): SimReadout {
    const { distanceM, elapsedMs } = this.readPose();
    const parts = {} as Record<PartName, PartMotion>;
    for (const name of PART_NAMES) {
      const b = this.bodies[name];
      const t = b.translation();
      const v = b.linvel();
      parts[name] = { x: t.x, y: t.y, rot: b.rotation(), vx: v.x, vy: v.y, w: b.angvel() };
    }
    const joints = {} as Record<Joint, JointMotion>;
    for (const joint of JOINTS) {
      const { parent, child } = JOINT_SPECS[joint];
      joints[joint] = {
        angle: wrapAngle(parts[child].rot - parts[parent].rot),
        speed: parts[child].w - parts[parent].w,
      };
    }
    return {
      parts,
      joints,
      footContact: {
        right:
          footBottom(parts.rightShin) <
          floorHeightAt(this.course, parts.rightShin.x) + FOOT_CONTACT_M,
        left:
          footBottom(parts.leftShin) <
          floorHeightAt(this.course, parts.leftShin.x) + FOOT_CONTACT_M,
      },
      sittingMs: this.sittingSinceMs === undefined ? 0 : elapsedMs - this.sittingSinceMs,
      distanceM,
      elapsedMs,
      status: this.status,
    };
  }

  /** WASM 側のメモリを返す。このあと使わない */
  free(): void {
    this.world.free();
  }
}
