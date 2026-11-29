// 画面ごとのカメラの位置（docs/screens.md の「カメラ」）。画面が変わったときは、短くなめらかに移す
import { SCREEN_LAYOUT, screenScale } from "./layout.ts";

export type Scene = "lobby" | "countdown" | "playing" | "result";

export const CAMERA = { followX: 0.4, lobbyStartX: 0.5, easeS: 0.4 } as const;

/** 何 m 分を画面に入れるか */
const VIEWPORT = {
  /** 画面の幅に入れたい長さ（m）。高さが足りないときは縮む */
  visibleWidthM: 9,
  /** 地面から画面の上までに入れたい高さ（m） */
  visibleHeightM: 3.6,
} as const;

/**
 * 画面の切り取り方を、ふつうと変えるときの設定。渡さなければ、横長の画面に合わせた今までの切り取り方にする
 */
export interface Framing {
  /** 画面の幅に入れる長さ（m） */
  visibleWidthM: number;
  /** 胴を置く位置（画面の左端からの、幅に対する割合） */
  followX: number;
  /** 地面より下に見せる高さの、画面の高さに対する割合 */
  groundBand: number;
  /** 背景（校舎・観客・万国旗・地面の線）を、手や札の大きさの何倍で描くか。万国旗は、画面の上からでなく地面から吊る */
  sceneryZoom: number;
}

/**
 * ひとりで遊ぶページの縦向き。幅を狭く切っておじさんを大きくし、地面を広く見せる。
 * 背景も同じだけ寄せて、縦長の画面で空が間延びしないようにする
 */
export const SOLO_PORTRAIT_FRAMING: Framing = {
  visibleWidthM: 4.4,
  followX: 0.38,
  groundBand: 0.28,
  sceneryZoom: 1.9,
};

export interface FrameLayout {
  /** 手・札・HUD の大きさ（layout.ts の screenScale） */
  ui: number;
  /** 背景の大きさ */
  sceneryUi: number;
  /** ゴールで寄る前の、地面の画面上の高さ（px） */
  groundY: number;
  /** ゴールで寄る前の、1 m の長さ（px） */
  pxPerM: number;
  followX: number;
}

export function frameLayout(width: number, height: number, framing?: Framing): FrameLayout {
  const ui = screenScale(width, height);
  if (!framing) {
    const groundY = height - SCREEN_LAYOUT.bandHeight * ui;
    const pxPerM = Math.min(width / VIEWPORT.visibleWidthM, groundY / VIEWPORT.visibleHeightM);
    return { ui, sceneryUi: ui, groundY, pxPerM, followX: CAMERA.followX };
  }
  const groundY = height * (1 - framing.groundBand);
  const pxPerM = Math.min(width / framing.visibleWidthM, groundY / VIEWPORT.visibleHeightM);
  return {
    ui,
    sceneryUi: ui * framing.sceneryZoom,
    groundY,
    pxPerM,
    followX: framing.followX,
  };
}

export class Camera {
  private scene: Scene = "lobby";
  private shownM: number | undefined;
  private transition: { fromM: number; startMs: number } | undefined;

  setScene(scene: Scene, nowMs: number): void {
    if (scene === this.scene) return;
    this.scene = scene;
    if (this.shownM !== undefined) {
      this.transition = { fromM: this.shownM, startMs: nowMs };
    }
  }

  centerM(
    torsoX: number,
    widthPx: number,
    pxPerM: number,
    nowMs: number,
    followX: number = CAMERA.followX,
  ): number {
    // 遊び方（S4）も練習モードを使うので、ロビーと同じくスタートラインを中央に置く
    const targetM =
      this.scene === "lobby" ? ((followX - CAMERA.lobbyStartX) * widthPx) / pxPerM : torsoX;
    if (this.transition !== undefined) {
      const { fromM, startMs } = this.transition;
      const progress = Math.max(0, (nowMs - startMs) / (CAMERA.easeS * 1000));
      if (progress < 1) {
        const eased = 1 - (1 - progress) ** 3;
        this.shownM = fromM + (targetM - fromM) * eased;
        return this.shownM;
      }
      this.transition = undefined;
    }
    this.shownM = targetM;
    return targetM;
  }
}
