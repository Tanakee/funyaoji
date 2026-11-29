// スマホを振ったかを、devicemotion の加速度で見分ける（docs/game.md の「玉入れの玉」）。React の外に置く

/**
 * 振ったとみなす加速度（m/s²。重力を除いた大きさ）。持ったまま歩く・向きを変えるくらいでは
 * 10 m/s² を超えない。投げるように腕を振ると 20 m/s² を超える
 */
export const SHAKE_THRESHOLD = 18;

const GRAVITY = 9.81;

type Vector = { x: number | null; y: number | null; z: number | null } | null | undefined;

function magnitude(v: Vector): number | undefined {
  if (!v || v.x === null || v.y === null || v.z === null) return undefined;
  const m = Math.hypot(v.x, v.y, v.z);
  return Number.isFinite(m) ? m : undefined;
}

/**
 * 重力を除いた加速度の大きさ。acceleration が読めない端末は、重力込みの値から重力のぶんを引いて見積もる。
 * 読めなければ undefined
 */
export function shakeAcceleration(
  acceleration: Vector,
  accelerationIncludingGravity: Vector,
): number | undefined {
  const plain = magnitude(acceleration);
  if (plain !== undefined) return plain;
  const withGravity = magnitude(accelerationIncludingGravity);
  return withGravity === undefined ? undefined : Math.abs(withGravity - GRAVITY);
}

/** 1回振るあいだに何度も閾値を超えるので、超えてから下がるまでを1回と数える */
export class ShakeDetector {
  private above = false;

  /** 振ったと分かったときだけ true */
  feed(acceleration: number | undefined): boolean {
    if (acceleration === undefined) return false;
    if (acceleration >= SHAKE_THRESHOLD) {
      if (this.above) return false;
      this.above = true;
      return true;
    }
    // 少し下がっただけで、もう1回と数えないよう、半分まで下がったら次を待つ
    if (acceleration < SHAKE_THRESHOLD / 2) this.above = false;
    return false;
  }
}

/** 振るたびに onShake を呼ぶ。戻り値で止める */
export function startListeningShake(onShake: () => void): () => void {
  const detector = new ShakeDetector();
  const onMotion = (event: DeviceMotionEvent) => {
    if (detector.feed(shakeAcceleration(event.acceleration, event.accelerationIncludingGravity))) {
      onShake();
    }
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
