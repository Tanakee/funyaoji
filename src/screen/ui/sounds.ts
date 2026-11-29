import oopsUrl from "./sounds/oops-trombone.mp3";
import pistolUrl from "./sounds/pistol.mp3";

export type SoundSlot =
  | "bgm"
  | "join"
  | "countdown"
  | "countdownLast"
  | "start"
  | "goal"
  | "cheer"
  | "fell"
  | "sat"
  | "groan"
  | "oops"
  | "hurdle"
  | "stationBell";

export interface SoundFile {
  url: string;
  gain: number;
}

// 外部素材はリポジトリに置かず、Worker が Workers KV から配信する（docs/cloudflare.md）。
const audioUrl = (key: string): string => `/audio/${key}`;

// gain はマスター音量に掛ける倍率。短い効果音はピーク -1 dBFS、BGM と歓声は -18 LUFS に調整済み。
// ハードルが倒れる音（hurdle）と駅の発車ベル・扉の合図（station〜）はファイルが無く、合成音で鳴らす。
export const SOUND_FILES: Partial<Record<SoundSlot, SoundFile>> = {
  bgm: { url: audioUrl("bgm/tengoku-to-jigoku.mp3"), gain: 0.3 },
  join: { url: audioUrl("sfx/taiko-kaka.mp3"), gain: 0.5 },
  countdown: { url: audioUrl("sfx/whistle-pip.mp3"), gain: 0.4 },
  countdownLast: { url: audioUrl("sfx/whistle-long.mp3"), gain: 0.4 },
  start: { url: pistolUrl, gain: 0.7 },
  goal: { url: audioUrl("sfx/fanfare.mp3"), gain: 0.55 },
  cheer: { url: audioUrl("sfx/cheer-outdoor.mp3"), gain: 0.6 },
  fell: { url: audioUrl("sfx/fall-dotein.mp3"), gain: 0.7 },
  sat: { url: audioUrl("sfx/fall-dosa.mp3"), gain: 0.7 },
  groan: { url: audioUrl("sfx/crowd-aa.mp3"), gain: 0.6 },
  // 失敗のオチの「ワワワワー」。素材を使わずに合成したので、リポジトリに置ける
  oops: { url: oopsUrl, gain: 0.6 },
};

export type SoundEffect =
  | "join"
  | "countdown"
  | "countdownLast"
  | "start"
  | "goal"
  | "fell"
  | "sat"
  | "disconnected"
  | "hurdle"
  | "stationGoal"
  | "stationDeparture";

// 最初の音と「ワワワワー」（oops）だけ、ファイルを使えないときに合成音で鳴らす。
// 転倒・座り込みのオチは、吹き出し（0.5 秒）と結果の画面（0.9 秒）が出たあとに鳴らす。
export const EFFECT_LAYERS: Record<SoundEffect, readonly { slot: SoundSlot; delayS: number }[]> = {
  join: [{ slot: "join", delayS: 0 }],
  countdown: [{ slot: "countdown", delayS: 0 }],
  countdownLast: [{ slot: "countdownLast", delayS: 0 }],
  start: [{ slot: "start", delayS: 0 }],
  goal: [
    { slot: "goal", delayS: 0 },
    { slot: "cheer", delayS: 0.2 },
  ],
  fell: [
    { slot: "fell", delayS: 0 },
    { slot: "groan", delayS: 0.3 },
    { slot: "oops", delayS: 1 },
  ],
  sat: [
    { slot: "sat", delayS: 0 },
    { slot: "groan", delayS: 0.3 },
    { slot: "oops", delayS: 1 },
  ],
  disconnected: [
    { slot: "oops", delayS: 0 },
    { slot: "groan", delayS: 0.1 },
  ],
  hurdle: [{ slot: "hurdle", delayS: 0 }],
  // 駅のゴールは、ファンファーレと歓声の代わりに発車ベルと扉の閉まる合図
  stationGoal: [{ slot: "stationBell", delayS: 0 }],
  stationDeparture: [{ slot: "stationBell", delayS: 0 }],
};
