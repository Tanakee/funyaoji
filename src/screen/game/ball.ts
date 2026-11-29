// 野次が投げる玉入れの玉の決まり（docs/game.md の「玉入れの玉」）。DOM にも PixiJS にも依存しない

export const BALL = {
  /** 玉の半径（m）。本物（直径約7cm）より大きくし、スクリーンで見えるようにする */
  radiusM: 0.08,
  /**
   * 玉の重さ（kg）。本物（約60g）では何も起きないので、1個で体がよろけ、倒れはしない重さにする。
   * 何個も続けて当たると倒れることがある（sim.test.ts で確かめる）
   */
  massKg: 3,
  friction: 0.6,
  /** 当たって少し跳ね返り、地面に転がる */
  restitution: 0.35,
  /** 投げる位置。胴から横に離す距離（m）と、地面からの高さ（m）。画面の外から飛んでくる */
  fromDistanceM: 3.4,
  fromHeightM: [2.4, 3.0] as const,
  /** 投げてから胴の位置に着くまでの時間（秒） */
  flightS: 0.55,
  /** 狙う高さの、胴の中心からのずれ（m）。頭から太ももまでのどこかに当たる */
  aimDyM: [-0.45, 0.45] as const,
  /** 玉を消すまでの時間（ミリ秒。物理の時間）。地面に転がってから消える */
  lifetimeMs: 4_000,
  /** 同時に置く玉の数。超えたら古い玉から消す */
  maxBalls: 8,
} as const;

/** 1回の投げ方。乱数は呼び出し側が決め、物理は同じ投げ方なら同じに動く */
export interface BallThrow {
  /** 投げてくる向き。-1 は左（後ろ）から、1 は右（前）から */
  side: -1 | 1;
  /** 0〜1。投げる高さ（fromHeightM の範囲） */
  height: number;
  /** 0〜1。狙う高さ（aimDyM の範囲） */
  aim: number;
}

/** 描画に渡す、玉のいまの位置と傾き。id は投げた順の番号で、色を決める */
export interface BallPose {
  id: number;
  x: number;
  y: number;
  rot: number;
}

const lerp = ([a, b]: readonly [number, number], t: number) =>
  a + (b - a) * Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0.5));

/** 乱数で投げ方を決める */
export function randomThrow(random: () => number = Math.random): BallThrow {
  return { side: random() < 0.5 ? -1 : 1, height: random(), aim: random() };
}

/**
 * 投げる位置と速さ。胴の中心（torso）の狙う高さへ、BALL.flightS で着く放物線にする
 */
export function ballLaunch(
  torso: { x: number; y: number },
  { side, height, aim }: BallThrow,
  gravity: number,
): { x: number; y: number; vx: number; vy: number } {
  const x = torso.x + side * BALL.fromDistanceM;
  const y = lerp(BALL.fromHeightM, height);
  const targetY = torso.y + lerp(BALL.aimDyM, aim);
  const t = BALL.flightS;
  return {
    x,
    y,
    vx: (torso.x - x) / t,
    vy: (targetY - y + 0.5 * gravity * t * t) / t,
  };
}
