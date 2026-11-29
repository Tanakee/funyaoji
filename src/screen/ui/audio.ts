/** Web Audio で音声ファイルを再生し、ファイルを使えないときは合成音を鳴らす。 */
import {
  EFFECT_LAYERS,
  SOUND_FILES,
  type SoundEffect,
  type SoundFile,
  type SoundSlot,
} from "./sounds.ts";

export type { SoundEffect } from "./sounds.ts";

type SoundSource = "file" | "synth";
type SlotState = "loading" | "ready" | "failed";
interface AudioDebug {
  slots: Record<SoundSlot, SlotState>;
  log: { effect: SoundEffect | "bgm"; slot: SoundSlot; source: SoundSource; atMs: number }[];
}

declare global {
  interface Window {
    /** 自動の確認用。開発のときだけ読み込みの状態と再生予約を記録する */
    __funyaojiAudio?: AudioDebug;
  }
}

export interface AudioState {
  ready: boolean;
  muted: boolean;
  unavailable: boolean;
  volume: number;
}
export interface ScreenAudio {
  unlock(): void;
  play(effect: SoundEffect): void;
  setPlaying(playing: boolean): void;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  dispose(): void;
}

export const DEFAULT_VOLUME = 0.6;

export const clampVolume = (volume: number): number =>
  Number.isNaN(volume) ? DEFAULT_VOLUME : Math.min(1, Math.max(0, volume));

// [開始秒, 周波数 Hz, 長さ秒, 終わりの周波数 Hz（滑降音だけ）]
type Note = readonly [number, number, number, number?];
const FALL_NOTES: readonly Note[] = [
  [0, 330, 0.4, 82.41],
  [0.1, 196, 0.35, 65.41],
];
// 失敗のオチの「ワワワワー」。B♭3 から半音ずつ下がる
const OOPS_NOTES: readonly Note[] = [
  [0, 233.08, 0.3],
  [0.34, 220, 0.3],
  [0.68, 207.65, 0.3],
  [1.02, 196, 0.9, 185],
];
// 電鈴の「ジリリリ」。高い2音を 50ms ごとに交互に鳴らす
const bell = (pulses: number): Note[] =>
  Array.from({ length: pulses }, (_, i) => [i * 0.05, i % 2 === 0 ? 1568 : 1976, 0.05]);
const EFFECTS: Record<SoundEffect, readonly Note[]> = {
  join: [
    [0, 659.25, 0.1],
    [0.1, 880, 0.18],
  ],
  countdown: [[0, 523.25, 0.12]],
  countdownLast: [[0, 783.99, 0.45]],
  start: [
    [0, 1046.5, 0.3],
    [0, 783.99, 0.3],
  ],
  goal: [
    [0, 523.25, 0.12],
    [0.12, 659.25, 0.12],
    [0.24, 783.99, 0.12],
    [0.36, 1046.5, 0.45],
  ],
  fell: FALL_NOTES,
  sat: FALL_NOTES,
  disconnected: OOPS_NOTES,
  // 角材が倒れて地面で跳ねる「カラン、コロン」
  hurdle: [
    [0, 1480, 0.07, 990],
    [0.08, 1175, 0.09, 784],
    [0.2, 1320, 0.06, 880],
  ],
  // 発車ベルのあとに、扉の閉まる合図の「ピンポーン」
  stationGoal: [...bell(24), [0.35, 988, 0.15], [0.5, 784, 0.35]],
  stationDeparture: bell(16),
};
// 2つ目以降の音で、ファイルを使えないときに合成音で鳴らすもの
const LAYER_NOTES: Partial<Record<SoundSlot, readonly Note[]>> = { oops: OOPS_NOTES };
// 120 BPM、8小節。跳ねる短いメロディーとベースを低い音量で繰り返す。
const MELODY = [
  72, 0, 76, 79, 0, 76, 74, 0, 72, 76, 0, 79, 81, 0, 79, 0, 69, 0, 72, 76, 0, 72, 71, 0, 69, 72, 0,
  76, 79, 0, 76, 0, 65, 0, 69, 72, 0, 74, 72, 0, 69, 72, 0, 77, 76, 0, 72, 0, 67, 0, 71, 74, 0, 76,
  74, 0, 71, 74, 0, 79, 74, 71, 72, 0,
];
const BASS = [48, 45, 41, 43];
const STEP_S = 0.25;
const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

async function loadSound(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

export class ScreenAudioPlayer implements ScreenAudio {
  private context: AudioContext | undefined;
  private master: GainNode | undefined;
  private readonly voices = new Map<AudioScheduledSourceNode, { gain: GainNode; bgm: boolean }>();
  // 読み込みに失敗したスロットは null で覚え、読み直さない。
  private readonly buffers = new Map<SoundSlot, { buffer: AudioBuffer; gain: number } | null>();
  private musicSource: SoundSource | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private playing = false;
  private muted = false;
  private volume = DEFAULT_VOLUME;
  private unavailable = false;
  private disposed = false;
  private resuming = false;
  private step = 0;
  private nextAt = 0;
  private readonly onChange: (state: AudioState) => void;
  private readonly files: Partial<Record<SoundSlot, SoundFile>>;
  private readonly load: (url: string) => Promise<ArrayBuffer>;
  private debug: AudioDebug | undefined;

  constructor(
    onChange: (state: AudioState) => void = () => {},
    options: {
      files?: Partial<Record<SoundSlot, SoundFile>>;
      load?: (url: string) => Promise<ArrayBuffer>;
    } = {},
  ) {
    this.onChange = onChange;
    this.files = options.files ?? SOUND_FILES;
    this.load = options.load ?? loadSound;
  }

  // 必ずキー／クリックのハンドラー内で呼ぶ。操作前の出来事は再生予約しない。
  unlock(): void {
    if (this.disposed || this.resuming) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        this.master.connect(this.context.destination);
        this.context.onstatechange = () => {
          if (this.disposed) return;
          this.notify();
          this.syncMusic();
        };
        this.loadFiles(this.context);
        this.unavailable = false;
      }
      if (this.context.state === "running") return;
      this.resuming = true;
      void this.context
        .resume()
        .then(() => {
          this.resuming = false;
          if (this.disposed) return;
          this.notify();
          this.syncMusic();
        })
        .catch(() => {
          this.resuming = false;
          if (!this.disposed) this.notify();
        });
    } catch {
      this.unavailable = true;
      this.notify();
    }
  }

  play(effect: SoundEffect): void {
    const ctx = this.context;
    // resume が完了する前でも、最初の操作で始まるカウントダウンは予約する。
    if (!ctx || this.disposed || this.muted || (ctx.state !== "running" && !this.resuming)) return;
    const now = ctx.currentTime;
    EFFECT_LAYERS[effect].forEach(({ slot, delayS }, index) => {
      const at = now + delayS;
      if (this.playFile(ctx, slot, at)) {
        this.logPlayback(effect, slot, "file", at);
      } else {
        const notes = index === 0 ? EFFECTS[effect] : LAYER_NOTES[slot];
        if (!notes) return;
        for (const [offset, frequency, duration, end] of notes) {
          this.note(at + offset, frequency, duration, 0.13, false, end);
        }
        this.logPlayback(effect, slot, "synth", at);
      }
    });
  }

  setPlaying(playing: boolean): void {
    if (this.disposed || this.playing === playing) return;
    this.playing = playing;
    this.syncMusic();
  }

  setMuted(muted: boolean): void {
    if (this.disposed || this.muted === muted) return;
    this.muted = muted;
    this.updateGain();
    // ミュート中に予約済みだった効果音を、解除したときに鳴らさない。
    if (muted) this.stopVoices(false);
    this.syncMusic();
    this.notify();
  }

  setVolume(volume: number): void {
    const level = clampVolume(volume);
    if (this.disposed || this.volume === level) return;
    this.volume = level;
    this.updateGain();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.timer);
    this.stopVoices(false);
    this.buffers.clear();
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close().catch(() => {});
    }
  }

  private updateGain(): void {
    if (this.context && this.master) {
      this.master.gain.setValueAtTime(this.muted ? 0 : this.volume, this.context.currentTime);
    }
  }

  private notify(): void {
    this.onChange({
      ready: !this.unavailable && this.context?.state === "running",
      muted: this.muted,
      unavailable: this.unavailable,
      volume: this.volume,
    });
  }

  private loadFiles(ctx: AudioContext): void {
    const slots = Object.keys(SOUND_FILES) as SoundSlot[];
    if (import.meta.env.DEV && typeof window !== "undefined") {
      this.debug = {
        slots: Object.fromEntries(
          slots.map((slot) => [slot, this.files[slot] ? "loading" : "failed"]),
        ) as AudioDebug["slots"],
        log: [],
      };
      window.__funyaojiAudio = this.debug;
    }
    for (const slot of slots) {
      const file = this.files[slot];
      if (file) void this.loadFile(ctx, slot, file);
    }
  }

  private async loadFile(
    ctx: AudioContext,
    slot: SoundSlot,
    { url, gain }: SoundFile,
  ): Promise<void> {
    let buffer: AudioBuffer;
    try {
      const data = await this.load(url);
      if (this.disposed) return;
      buffer = await ctx.decodeAudioData(data);
    } catch (error) {
      if (this.disposed) return;
      this.buffers.set(slot, null);
      if (import.meta.env.DEV && this.debug) this.debug.slots[slot] = "failed";
      const fallback =
        slot === "cheer" || slot === "groan" ? "この音は鳴らしません" : "合成音で再生します";
      console.warn(`[audio] ${slot}（${url}）を読み込めませんでした。${fallback}。`, error);
      return;
    }
    if (this.disposed) return;
    this.buffers.set(slot, { buffer, gain });
    if (import.meta.env.DEV && this.debug) this.debug.slots[slot] = "ready";
    if (slot === "bgm" && this.musicSource === "synth") this.syncMusic();
  }

  private logPlayback(
    effect: SoundEffect | "bgm",
    slot: SoundSlot,
    source: SoundSource,
    at: number,
  ): void {
    if (import.meta.env.DEV && this.debug) {
      this.debug.log.push({ effect, slot, source, atMs: at * 1000 });
      console.debug(`[audio] ${effect} → ${slot} (${source})`);
    }
  }

  private syncMusic(): void {
    const ctx = this.context;
    const availableSource = this.buffers.get("bgm") ? "file" : "synth";
    const source =
      this.playing && !this.muted && !this.disposed && ctx?.state === "running"
        ? availableSource
        : undefined;
    if (this.musicSource === source) return;
    this.musicSource = source;
    clearInterval(this.timer);
    this.timer = undefined;
    this.stopVoices(true);
    if (!source || !ctx) return;
    if (source === "file") {
      const at = ctx.currentTime;
      this.playFile(ctx, "bgm", at);
      this.logPlayback("bgm", "bgm", source, at);
      return;
    }
    this.step = 0;
    this.nextAt = ctx.currentTime + 0.02;
    this.logPlayback("bgm", "bgm", source, this.nextAt);
    this.scheduleMusic();
    this.timer = setInterval(() => this.scheduleMusic(), 50);
  }

  private playFile(ctx: AudioContext, slot: SoundSlot, at: number): boolean {
    const file = this.buffers.get(slot);
    if (!file) return false;
    const voice = ctx.createBufferSource();
    voice.buffer = file.buffer;
    voice.loop = slot === "bgm";
    const gain = ctx.createGain();
    gain.gain.value = file.gain;
    this.startVoice(voice, gain, voice.loop, at);
    return true;
  }

  private scheduleMusic(): void {
    const ctx = this.context;
    if (!ctx || ctx.state !== "running") return;
    // バックグラウンドから戻ったとき、過去の音をまとめて鳴らさない。
    if (this.nextAt < ctx.currentTime) this.nextAt = ctx.currentTime + 0.02;
    while (this.nextAt < ctx.currentTime + 0.15) {
      const pitch = MELODY[this.step % MELODY.length]!;
      if (pitch) this.note(this.nextAt, hz(pitch), 0.16, 0.035, true);
      if (this.step % 2 === 0) {
        this.note(
          this.nextAt,
          hz(BASS[Math.floor(this.step / 16) % BASS.length]!),
          0.22,
          0.045,
          true,
        );
      }
      this.nextAt += STEP_S;
      this.step++;
    }
  }

  private note(
    at: number,
    frequency: number,
    duration: number,
    volume: number,
    bgm: boolean,
    end?: number,
  ): void {
    const ctx = this.context!;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = bgm ? "triangle" : "sine";
    oscillator.frequency.setValueAtTime(frequency, at);
    if (end) oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    this.startVoice(oscillator, gain, bgm, at);
    oscillator.stop(at + duration + 0.01);
  }

  private startVoice(
    voice: AudioScheduledSourceNode,
    gain: GainNode,
    bgm: boolean,
    at: number,
  ): void {
    voice.connect(gain);
    gain.connect(this.master!);
    this.voices.set(voice, { gain, bgm });
    voice.onended = () => {
      voice.disconnect();
      gain.disconnect();
      this.voices.delete(voice);
    };
    voice.start(at);
  }

  private stopVoices(onlyMusic: boolean): void {
    for (const [voice, { gain, bgm }] of this.voices) {
      if (onlyMusic && !bgm) continue;
      voice.onended = null;
      voice.stop();
      voice.disconnect();
      gain.disconnect();
      this.voices.delete(voice);
    }
  }
}
