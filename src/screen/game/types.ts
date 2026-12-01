// スクリーンのゲーム（物理演算と描画）と、その外（React の UI・通信）のあいだの形（docs/design.md の「ディレクトリ構成」）
import type { SoloInputLog } from "../../shared/api.ts";
import type { Joint, Mode, PlayResult } from "../../shared/messages.ts";
import type { GhostTrack } from "./ai/ghost.ts";
import type { RecordPlayback } from "./ai/playback.ts";
import type { UncleArt } from "./art.ts";
import type { Framing } from "./camera.ts";
import type { ImpactOutcome, SfxStyle, SlowmoStyle } from "./moments.ts";
import type { BubbleStyle } from "./speech.ts";
import type { StringStyle } from "./strings.ts";

/**
 * 関節ごとの入力。0〜1 の目標の位置。
 * 股関節は 0 が後ろ・1 が前、ひざは 0 が伸ばした・1 が曲げた。
 * 傾き（tilt）もキーボードも、この形に直して書き込む。記録の再生中はゲームが書き込む
 */
export type JointInputs = Record<Joint, number>;

/**
 * 席の状態。joined は room の joints にいる（active は入力が届いている）。
 * reserved は抜けて、つなぎ直しを待っている（残り秒数）
 */
export type SeatState =
  | { kind: "empty" }
  | { kind: "joined"; active: boolean }
  | { kind: "reserved"; remainingSec: number };

export interface SeatView {
  state: SeatState;
  /** 手首の布の上の札に部位の名前を出す（ロビーと遊び方） */
  showName: boolean;
  /** 遊び方で準備OKになった部位に OK! を出す */
  ready: boolean;
  /** 遊び方で動かした部位の横に名前を出す */
  moveName: boolean;
  /** キーボードで動かしているときの、キーの表示 */
  key?: string;
}

export type Seats = Record<Joint, SeatView>;

/** プレイの終わり方のうち、ゲームが決めるもの。切断は通信の側が決める */
export type GameResult = PlayResult & { outcome: Exclude<PlayResult["outcome"], "disconnected"> };

export interface GameOptions {
  /** 描画の Canvas を入れる要素。大きさはこの要素に合わせる */
  container: HTMLElement;
  /** 毎フレーム読む入力。呼び出し側が持ち、記録の再生中はゲームが書き換える */
  inputs: JointInputs;
  /** 1回の走りにつき1回だけ呼ぶ。speech は吹き出しの台詞 */
  onEnd: (result: GameResult, speech?: string) => void;
  /** 走りの途中で記録が尽きたら、その走りで1回だけ呼ぶ */
  onPlaybackExhausted?: () => void;
  /** AI の影がゴールしたら、その走りで1回だけ呼ぶ。timeMs は影のタイム */
  onGhostGoal?: (timeMs: number) => void;
  /** 転倒・座り込みで終わったフレームに呼ぶ。onEnd は、その瞬間の演出のあとに呼ぶ */
  onImpact?: (outcome: ImpactOutcome) => void;
  /** 障害物モードで、ハードルが倒れたフレームに呼ぶ（1本につき1回） */
  onHurdleDown?: () => void;
  /** デバッグでゴール直前のスローを切り替える。省略時は MOMENTS.slowmo.defaultStyle */
  slowmoStyle?: SlowmoStyle;
  /** デバッグで擬音の文字の形を切り替える。省略時は MOMENTS.sfx.defaultStyle */
  sfxStyle?: SfxStyle;
  /** おじさんの部位画像。省略時は UNCLE_ART を使う */
  art?: UncleArt;
  /** AI の影の部位の画像。渡したときだけ読み込む（ひとりで遊ぶページだけ） */
  ghostArt?: UncleArt;
  /** デバッグで吹き出しの形を切り替える。省略時は SPEECH.defaultStyle */
  bubbleStyle?: BubbleStyle;
  /** 糸の見た目（?string= で切り替える）。省略時は DEFAULT_STRING_STYLE */
  stringStyle?: StringStyle;
  /** 読み込みの段階が終わるたびに、終わった割合（0〜1）を渡す */
  onProgress?: (progress: number) => void;
  /** true を返す間は、Canvas の左上の距離とタイム、右上の道のりを描かない（ひとりで遊ぶページの縦向きは、Canvas の外に出す） */
  hideHud?: () => boolean;
  /** 画面の切り取り方（camera.ts の Framing）。undefined を返す間は、横長の画面に合わせたふつうの切り取り方にする */
  framing?: () => Framing | undefined;
}

export interface GamePerf {
  fps: number;
  frameAvgMs: number | undefined;
  frameMaxMs: number | undefined;
  callbackAvgMs: number | undefined;
  stepAvgMs: number | undefined;
}

export interface Game {
  inputLog(): SoloInputLog | undefined;
  /** 直近1秒の描画と物理演算の計測 */
  perf(): GamePerf;
  /** 席の状態を、手・糸・部位の色に出す */
  setSeats(seats: Seats): void;
  /** おじさんをスタートラインに立たせ直し、止めて待つ。タイムは 0 に戻る。mode はこの走りのモード */
  reset(mode: Mode, playback?: RecordPlayback, ghost?: GhostTrack): void;
  /** 物理演算とタイムを進め始める。reset() のあとに呼ぶ */
  start(): void;
  /**
   * もっとふにゃふにゃ（hard）のカウントダウンで、胴を吊っていた支え糸を切って落とす。
   * 開始の合図の SUPPORT.cut.beforeStartMs 前に呼ぶ。ほかのモードと、カウントダウンの外では何もしない
   */
  cutSupport(): void;
  /**
   * おじさんを空中に吊り直して関節を動かす。距離とタイムは進めず、ゴールと転倒は判定しない。
   * mode は選んでいるモード。プレイ中と同じ関節のモーターで動かす
   */
  practice(mode: Mode): void;
  /**
   * 物理演算とタイムをいまの場所で止め、最後の絵を残す。onEnd は呼ばない。いまの距離（m）を返す。
   * showResult のときは、結果の画面の表示にする（距離とタイムを消し、止まった場所を映す）
   */
  stop(options?: { showResult?: boolean }): number;
  /**
   * 野次の玉入れの玉を、おじさんに向けて投げる（docs/game.md の「玉入れの玉」）。
   * 走っている間（GO! のあと、終わるまで）だけ投げ、投げたら true
   */
  throwBall(): boolean;
  /** いまの距離（m）とタイム（ms）。最後に描いたフレームの値 */
  hud(): { distanceM: number; elapsedMs: number; ghostDistanceM?: number };
  /** Canvas と物理演算の世界を片付ける */
  destroy(): void;
}

/** 傾き（度。0 が水平、90 が手前に立てた状態）を入力に直す */
export function tiltToInput(angleDeg: number): number {
  return Math.min(1, Math.max(0, angleDeg / 90));
}
