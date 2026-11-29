// スマホを振ったかを、devicemotion の加速度で見分ける（docs/game.md の「玉入れの玉」）。React の外に置く

/**
 * 振ったとみなす加速度（m/s²。重力を除いた大きさ）。持ったまま歩く・向きを変えるくらいでは
 * 10 m/s² を超えない。腕を振ると 15 m/s² を超える
 */
export const SHAKE_THRESHOLD = 15;
/**
 * 1回の振りの、行きと戻りのあいだの長さ（ミリ秒）。振ると、強い加速度が逆の向きに続けて来る。
 * 机に置いた・ぶつけたときは、強い加速度が1つの向きにしか来ないので、投げない
 */
export const SHAKE_WINDOW_MS = 600;
/** 行きから戻りまでに要る時間（ミリ秒）。置いたときの細かい跳ね返りを、戻りと数えない */
export const SHAKE_MIN_GAP_MS = 60;
/** 聞き始めてから無視する時間（ミリ秒）。聞き始めに大きな値が1回届く端末がある */
export const SHAKE_SETTLE_MS = 300;
/** 逆の向きとみなす、向きの内積の上限（-1 が真逆）。向きが 120 度より開いていれば逆とみなす */
const OPPOSITE_DOT = -0.5;
/** 重力込みの値から重力を見積もるときの、なめらかにする割合（毎回の新しい値の重み） */
const GRAVITY_SMOOTHING = 0.1;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

type RawVector = { x: number | null; y: number | null; z: number | null } | null | undefined;

function toVec(v: RawVector): Vec3 | undefined {
  if (!v || v.x === null || v.y === null || v.z === null) return undefined;
  if (![v.x, v.y, v.z].every(Number.isFinite)) return undefined;
  return { x: v.x, y: v.y, z: v.z };
}

const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z);

/**
 * 重力を除いた加速度（向き付き）。acceleration が読めればそのまま使う。読めない端末は、
 * 重力込みの値をなめらかにしたものを重力とみなし、それを引く
 */
export class LinearAcceleration {
  private gravity: Vec3 | undefined;
  /** 最後に使ったのが、重力を除いた値（plain）か、重力込みからの見積もり（estimated）か */
  source: "plain" | "estimated" | undefined;

  read(acceleration: RawVector, accelerationIncludingGravity: RawVector): Vec3 | undefined {
    const plain = toVec(acceleration);
    if (plain) {
      this.source = "plain";
      return plain;
    }
    const raw = toVec(accelerationIncludingGravity);
    if (!raw) return undefined;
    this.source = "estimated";
    const k = GRAVITY_SMOOTHING;
    const g = this.gravity;
    this.gravity = g
      ? { x: g.x + (raw.x - g.x) * k, y: g.y + (raw.y - g.y) * k, z: g.z + (raw.z - g.z) * k }
      : raw;
    return {
      x: raw.x - this.gravity.x,
      y: raw.y - this.gravity.y,
      z: raw.z - this.gravity.z,
    };
  }
}

/**
 * 強い加速度（SHAKE_THRESHOLD 以上）の向きを追い、逆の向きの強い加速度が続いたら、1回振ったとみなす。
 * 同じ向きが続くあいだは、同じ「行き」と数える
 */
export class ShakeDetector {
  private readonly startedAt: number;
  /** いまの「行き」。向き（長さ1）と、始まった時刻と、最後に強かった時刻 */
  private stroke: { dir: Vec3; startedAt: number; lastAt: number } | undefined;

  /** startedAt は聞き始めた時刻 */
  constructor(startedAt = 0) {
    this.startedAt = startedAt;
  }

  /** 振ったと分かったときだけ true。nowMs は届いた時刻 */
  feed(acceleration: Vec3 | undefined, nowMs: number): boolean {
    if (!acceleration || nowMs - this.startedAt < SHAKE_SETTLE_MS) return false;
    const m = length(acceleration);
    if (m < SHAKE_THRESHOLD) return false;
    const dir = { x: acceleration.x / m, y: acceleration.y / m, z: acceleration.z / m };
    const stroke = this.stroke;
    if (!stroke || nowMs - stroke.lastAt > SHAKE_WINDOW_MS) {
      this.stroke = { dir, startedAt: nowMs, lastAt: nowMs };
      return false;
    }
    const dot = dir.x * stroke.dir.x + dir.y * stroke.dir.y + dir.z * stroke.dir.z;
    if (dot > OPPOSITE_DOT) {
      // 同じ「行き」が続いている
      if (dot > 0) stroke.lastAt = nowMs;
      return false;
    }
    if (nowMs - stroke.startedAt < SHAKE_MIN_GAP_MS) {
      // すぐに逆を向いたのは、置いたときの跳ね返り。新しい「行き」として数え直す
      this.stroke = { dir, startedAt: nowMs, lastAt: nowMs };
      return false;
    }
    this.stroke = undefined;
    return true;
  }
}

/** 加速度を読むたびに呼ぶ。magnitude は重力を除いた大きさ（読めなければ undefined） */
export type MotionSample = { magnitude: number | undefined; source: LinearAcceleration["source"] };

/** 振るたびに onShake を呼ぶ。onSample は確かめる表示（?debug）のため。戻り値で止める */
export function startListeningShake(
  onShake: () => void,
  onSample?: (sample: MotionSample) => void,
): () => void {
  const detector = new ShakeDetector(performance.now());
  const linear = new LinearAcceleration();
  const onMotion = (event: DeviceMotionEvent) => {
    const a = linear.read(event.acceleration, event.accelerationIncludingGravity);
    onSample?.({ magnitude: a && length(a), source: linear.source });
    if (detector.feed(a, performance.now())) onShake();
  };
  window.addEventListener("devicemotion", onMotion);
  return () => window.removeEventListener("devicemotion", onMotion);
}

function getMotionPermissionRequest() {
  const Motion = globalThis.DeviceMotionEvent as
    | (typeof DeviceMotionEvent & { requestPermission?: () => Promise<PermissionState> })
    | undefined;
  return typeof Motion?.requestPermission === "function"
    ? Motion.requestPermission.bind(Motion)
    : undefined;
}

/** 動きを読む前に、許可の確認が出る環境か（iOS の Safari など） */
export function needsMotionPermission(): boolean {
  return getMotionPermissionRequest() !== undefined;
}

/**
 * このページで動きの許可をもらったか。順番待ちと野次専門を行き来して画面が作り直されても、求め直さない。
 * 許可の要らない環境は、はじめから許可済み
 */
let granted: boolean | undefined;
export function motionGranted(): boolean {
  granted ??= !needsMotionPermission();
  return granted;
}

/** 動きの読み取りの許可を求める。要らない環境は許可済みとして扱う。タップの中で呼ぶこと */
export async function requestMotionPermission(): Promise<boolean> {
  const requestPermission = getMotionPermissionRequest();
  if (requestPermission === undefined) return (granted = true);
  try {
    granted = (await requestPermission()) === "granted";
  } catch {
    // HTTPS でないときや、タップの外で呼んだときに投げる
    granted = false;
  }
  return granted;
}
