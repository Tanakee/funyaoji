import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_VOLUME, ScreenAudioPlayer } from "./audio.ts";
import { SOUND_FILES } from "./sounds.ts";

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
});
const gainNode = () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() });
const oscillatorNode = () => ({
  frequency: param(),
  type: "sine",
  connect: vi.fn(),
  disconnect: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  onended: null,
});
const bufferSourceNode = () => ({
  buffer: null,
  loop: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  onended: null as (() => void) | null,
});
const decodedBuffer = {} as AudioBuffer;

class FakeContext {
  static latest: FakeContext;
  state = "suspended";
  destination = {};
  onstatechange: (() => void) | null = null;
  gains: ReturnType<typeof gainNode>[] = [];
  oscillators: ReturnType<typeof oscillatorNode>[] = [];
  bufferSources: ReturnType<typeof bufferSourceNode>[] = [];
  decodeAudioData = vi.fn(async (_data: ArrayBuffer) => decodedBuffer);
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => {
    this.state = "closed";
  });
  constructor() {
    FakeContext.latest = this;
  }
  get currentTime() {
    return Date.now() / 1000;
  }
  createGain() {
    const gain = gainNode();
    this.gains.push(gain);
    return gain;
  }
  createOscillator() {
    const oscillator = oscillatorNode();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createBufferSource() {
    const source = bufferSourceNode();
    this.bufferSources.push(source);
    return source;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", FakeContext);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ScreenAudioPlayer", () => {
  it("操作前の音を捨て、resume 中でも最初のカウント音を予約する", async () => {
    const changed = vi.fn();
    const audio = new ScreenAudioPlayer(changed, { files: {} });
    audio.play("join");
    expect(changed).not.toHaveBeenCalled();
    audio.unlock();
    const ctx = FakeContext.latest;
    audio.play("countdown");
    expect(ctx.oscillators).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith({
      ready: true,
      muted: false,
      unavailable: false,
      volume: DEFAULT_VOLUME,
    });
    expect(ctx.oscillators).toHaveLength(1);
    audio.dispose();
  });

  it("音量は音を有効にする前後でマスターゲインに反映される", async () => {
    const changed = vi.fn();
    const audio = new ScreenAudioPlayer(changed, { files: {} });
    audio.setVolume(0.3);
    expect(changed).toHaveBeenLastCalledWith({
      ready: false,
      muted: false,
      unavailable: false,
      volume: 0.3,
    });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    const master = ctx.gains[0]!.gain;
    expect(master.value).toBe(0.3);
    audio.setVolume(0.8);
    expect(master.setValueAtTime).toHaveBeenLastCalledWith(0.8, ctx.currentTime);
    audio.setMuted(true);
    expect(master.setValueAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime);
    audio.setVolume(0.4);
    expect(master.setValueAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime);
    audio.setMuted(false);
    expect(master.setValueAtTime).toHaveBeenLastCalledWith(0.4, ctx.currentTime);
    expect(changed).toHaveBeenLastCalledWith({
      ready: true,
      muted: false,
      unavailable: false,
      volume: 0.4,
    });
    audio.dispose();
  });

  it("音量を 0 から 1 の範囲に収める", () => {
    const audio = new ScreenAudioPlayer(undefined, { files: {} });
    audio.setVolume(-0.2);
    audio.unlock();
    const ctx = FakeContext.latest;
    const master = ctx.gains[0]!.gain;
    expect(master.value).toBe(0);
    audio.setVolume(1.5);
    expect(master.setValueAtTime).toHaveBeenLastCalledWith(1, ctx.currentTime);
    audio.dispose();
  });

  it("BGM を重ねず、停止後の予約とタイマーを消す", async () => {
    const audio = new ScreenAudioPlayer(undefined, { files: {} });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    audio.setPlaying(true);
    expect(vi.getTimerCount()).toBe(1);
    const first = ctx.oscillators.length;
    audio.setPlaying(true);
    expect(ctx.oscillators).toHaveLength(first);
    await vi.advanceTimersByTimeAsync(17_000); // 16秒の1周を超えて続く
    expect(ctx.oscillators.at(-1)!.start.mock.calls[0]![0]).toBeGreaterThan(ctx.currentTime - 0.3);
    audio.setPlaying(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.oscillators.every((o) => o.disconnect.mock.calls.length > 0)).toBe(true);
    const stopped = ctx.oscillators.length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.oscillators).toHaveLength(stopped);
    audio.dispose();
  });

  it("ミュートは全音を止め、解除時は BGM だけを再開する", async () => {
    const audio = new ScreenAudioPlayer(undefined, { files: {} });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    audio.setPlaying(true);
    audio.play("goal");
    audio.setMuted(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.gains[0]!.gain.setValueAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime);
    expect(ctx.oscillators.every((o) => o.disconnect.mock.calls.length > 0)).toBe(true);
    const muted = ctx.oscillators.length;
    audio.play("join");
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.oscillators).toHaveLength(muted);
    audio.setMuted(false);
    expect(vi.getTimerCount()).toBe(1);
    expect(ctx.oscillators.slice(muted).every((o) => o.type === "triangle")).toBe(true);
    audio.dispose();
    audio.dispose();
    expect(ctx.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("音が利用できない環境でも例外を投げず知らせる", () => {
    vi.stubGlobal("AudioContext", undefined);
    const changed = vi.fn();
    const audio = new ScreenAudioPlayer(changed, { files: {} });
    expect(() => audio.unlock()).not.toThrow();
    expect(changed).toHaveBeenLastCalledWith({
      ready: false,
      muted: false,
      unavailable: true,
      volume: DEFAULT_VOLUME,
    });
    audio.setVolume(0.2);
    expect(changed).toHaveBeenLastCalledWith({
      ready: false,
      muted: false,
      unavailable: true,
      volume: 0.2,
    });
    expect(() => {
      audio.play("fell");
      audio.setPlaying(true);
      audio.dispose();
    }).not.toThrow();
  });

  it("resume が失敗しても再操作で試せ、破棄後に BGM を再開しない", async () => {
    const audio = new ScreenAudioPlayer(undefined, { files: {} });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    ctx.state = "suspended";
    ctx.resume.mockRejectedValueOnce(new Error("blocked"));
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    audio.unlock();
    audio.setPlaying(true);
    audio.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.close).toHaveBeenCalledOnce();
  });

  it("操作のときだけファイルを一度読み込み、同じバッファーを指定の音量で繰り返し使う", async () => {
    const data = new ArrayBuffer(1);
    const load = vi.fn(async () => data);
    const audio = new ScreenAudioPlayer(undefined, {
      files: { join: { url: "/join.mp3", gain: 0.5 } },
      load,
    });
    audio.play("join");
    expect(load).not.toHaveBeenCalled();
    audio.unlock();
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    audio.unlock();
    const ctx = FakeContext.latest;
    expect(load.mock.calls).toEqual([["/join.mp3"]]);
    expect(ctx.decodeAudioData.mock.calls).toEqual([[data]]);
    expect(ctx.bufferSources).toHaveLength(0);

    audio.play("join");
    audio.play("join");
    expect(ctx.bufferSources.map((source) => source.buffer)).toEqual([
      decodedBuffer,
      decodedBuffer,
    ]);
    expect(ctx.bufferSources[0]!.connect).toHaveBeenCalledWith(ctx.gains[1]);
    expect(ctx.gains[1]!.gain.value).toBe(0.5);
    expect(ctx.gains[1]!.connect).toHaveBeenCalledWith(ctx.gains[0]);
    expect(ctx.oscillators).toHaveLength(0);
    const source = ctx.bufferSources[0]!;
    source.onended?.();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(ctx.gains[1]!.disconnect).toHaveBeenCalledOnce();
    audio.dispose();
    expect(source.stop).not.toHaveBeenCalled();
  });

  it("ゴール音の 0.2 秒後に歓声を予約する", async () => {
    const debugWindow: Pick<Window, "__funyaojiAudio"> = {};
    vi.stubGlobal("window", debugWindow);
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const audio = new ScreenAudioPlayer(undefined, {
      files: { goal: { url: "/goal.mp3", gain: 0.55 }, cheer: { url: "/cheer.mp3", gain: 0.6 } },
      load: async () => new ArrayBuffer(1),
    });
    audio.unlock();
    expect(debugWindow.__funyaojiAudio?.slots).toMatchObject({ goal: "loading", cheer: "loading" });
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    audio.play("goal");
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.bufferSources[0]!.start).toHaveBeenCalledWith(ctx.currentTime);
    expect(ctx.bufferSources[1]!.start).toHaveBeenCalledWith(ctx.currentTime + 0.2);
    expect(ctx.gains.map(({ gain }) => gain.value)).toEqual([0.6, 0.55, 0.6]);
    expect(debugWindow.__funyaojiAudio?.slots).toMatchObject({ goal: "ready", cheer: "ready" });
    expect(debugWindow.__funyaojiAudio?.log).toEqual([
      { effect: "goal", slot: "goal", source: "file", atMs: ctx.currentTime * 1000 },
      { effect: "goal", slot: "cheer", source: "file", atMs: (ctx.currentTime + 0.2) * 1000 },
    ]);
    expect(debug.mock.calls).toEqual([
      ["[audio] goal → goal (file)"],
      ["[audio] goal → cheer (file)"],
    ]);
    audio.dispose();
  });

  it("駅の発車ベルとチャイムはファイルを読まずに指定の時刻で鳴らす", async () => {
    const load = vi.fn();
    const audio = new ScreenAudioPlayer(undefined, { files: {}, load });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    audio.play("stationGoal");
    expect(ctx.oscillators).toHaveLength(26);
    expect(ctx.oscillators[0]!.start).toHaveBeenCalledWith(ctx.currentTime);
    expect(ctx.oscillators[23]!.stop).toHaveBeenCalledWith(ctx.currentTime + 1.15 + 0.05 + 0.01);
    expect(ctx.oscillators[24]!.start).toHaveBeenCalledWith(ctx.currentTime + 0.35);
    expect(ctx.oscillators[25]!.start).toHaveBeenCalledWith(ctx.currentTime + 0.5);

    audio.play("stationDeparture");
    expect(ctx.oscillators).toHaveLength(42);
    expect(ctx.oscillators[26]!.start).toHaveBeenCalledWith(ctx.currentTime);
    expect(ctx.oscillators[41]!.stop).toHaveBeenCalledWith(ctx.currentTime + 0.75 + 0.05 + 0.01);
    expect(load).not.toHaveBeenCalled();
    expect(ctx.bufferSources).toHaveLength(0);
    audio.dispose();
  });

  it.each(["fell", "sat"] as const)(
    "%s は、主音の 0.3 秒後にうめき声、1 秒後にトロンボーンを予約する",
    async (effect) => {
      const load = vi.fn(async () => new ArrayBuffer(1));
      const audio = new ScreenAudioPlayer(undefined, {
        files: { [effect]: SOUND_FILES[effect], groan: SOUND_FILES.groan, oops: SOUND_FILES.oops },
        load,
      });
      audio.unlock();
      await vi.advanceTimersByTimeAsync(0);
      const ctx = FakeContext.latest;
      const now = ctx.currentTime;
      audio.play(effect);
      expect(load).toHaveBeenCalledWith(SOUND_FILES.oops!.url);
      expect(ctx.bufferSources.map((source) => source.start.mock.calls[0]![0])).toEqual([
        now,
        now + 0.3,
        now + 1,
      ]);
      expect(ctx.gains.map(({ gain }) => gain.value)).toEqual([0.6, 0.7, 0.6, 0.6]);
      expect(ctx.oscillators).toHaveLength(0);
      audio.dispose();
    },
  );

  it("切断時はトロンボーンの 0.1 秒後にうめき声を予約する", async () => {
    const audio = new ScreenAudioPlayer(undefined, {
      files: { oops: { url: "/oops.mp3", gain: 0.6 }, groan: { url: "/groan.mp3", gain: 0.5 } },
      load: async () => new ArrayBuffer(1),
    });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    audio.play("disconnected");
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.bufferSources[0]!.start).toHaveBeenCalledWith(ctx.currentTime);
    expect(ctx.bufferSources[1]!.start).toHaveBeenCalledWith(ctx.currentTime + 0.1);
    expect(ctx.gains.map(({ gain }) => gain.value)).toEqual([0.6, 0.6, 0.5]);
    audio.dispose();
  });

  it("トロンボーンの読み込みに失敗すると4音の合成音を鳴らす", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const audio = new ScreenAudioPlayer(undefined, {
      files: { oops: SOUND_FILES.oops },
      load: async () => {
        throw new Error("missing");
      },
    });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const ctx = FakeContext.latest;
    const now = ctx.currentTime;
    audio.play("disconnected");
    expect(ctx.bufferSources).toHaveLength(0);
    expect(
      ctx.oscillators.map((oscillator) => oscillator.frequency.setValueAtTime.mock.calls),
    ).toEqual([[[233.08, now]], [[220, now + 0.34]], [[207.65, now + 0.68]], [[196, now + 1.02]]]);
    expect(ctx.oscillators[3]!.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      185,
      now + 1.02 + 0.9,
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/oops.*合成音で再生します/),
      expect.any(Error),
    );
    audio.dispose();
  });

  it("主音とトロンボーンは合成音で鳴らし、歓声とうめき声は省く", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const load = vi.fn(async () => {
        throw new Error("missing");
      });
      const audio = new ScreenAudioPlayer(undefined, {
        files: {
          goal: { url: "/goal.mp3", gain: 0.55 },
          cheer: { url: "/cheer.mp3", gain: 0.6 },
          groan: { url: "/groan.mp3", gain: 0.6 },
        },
        load,
      });
      audio.unlock();
      await vi.advanceTimersByTimeAsync(0);
      audio.unlock();
      audio.play("goal");
      audio.play("fell");
      const ctx = FakeContext.latest;
      // ゴール 4 音、転倒 2 音、転倒のオチ 4 音
      expect(ctx.oscillators).toHaveLength(10);
      expect(ctx.bufferSources).toHaveLength(0);
      expect(load).toHaveBeenCalledTimes(3);
      expect(warn.mock.calls.map(([message]) => message)).toEqual([
        expect.stringMatching(/goal.*\/goal\.mp3.*合成音/),
        expect.stringMatching(/cheer.*\/cheer\.mp3.*鳴らしません/),
        expect.stringMatching(/groan.*\/groan\.mp3.*鳴らしません/),
      ]);
      audio.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it("再生中に BGM のデコードが終わると、合成音からループ再生に切り替える", async () => {
    const audio = new ScreenAudioPlayer(undefined, {
      files: { bgm: { url: "/bgm.mp3", gain: 0.3 } },
      load: async () => new ArrayBuffer(1),
    });
    let finishDecode!: (buffer: AudioBuffer) => void;
    const decode = new Promise<AudioBuffer>((resolve) => {
      finishDecode = resolve;
    });
    audio.unlock();
    const ctx = FakeContext.latest;
    ctx.decodeAudioData.mockReturnValueOnce(decode);
    await vi.advanceTimersByTimeAsync(0);
    audio.setPlaying(true);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
    expect(ctx.bufferSources).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(1);

    finishDecode(decodedBuffer);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(
      ctx.oscillators.every((oscillator) => oscillator.disconnect.mock.calls.length === 1),
    ).toBe(true);
    expect(ctx.bufferSources).toHaveLength(1);
    const first = ctx.bufferSources[0]!;
    expect(first.loop).toBe(true);
    expect(first.start).toHaveBeenCalledWith(ctx.currentTime);
    expect(ctx.gains.at(-1)!.gain.value).toBe(0.3);
    ctx.onstatechange?.();
    expect(ctx.bufferSources).toHaveLength(1);
    audio.setPlaying(false);
    expect(first.stop).toHaveBeenCalledOnce();
    audio.setPlaying(true);
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.bufferSources[1]!.start).toHaveBeenCalledWith(ctx.currentTime);
    audio.dispose();
  });

  it("プレイの停止は BGM を止め、ミュートと破棄は効果音も止める", async () => {
    const audio = new ScreenAudioPlayer(undefined, {
      files: {
        bgm: { url: "/bgm.mp3", gain: 0.3 },
        goal: { url: "/goal.mp3", gain: 0.55 },
        cheer: { url: "/cheer.mp3", gain: 0.6 },
      },
      load: async () => new ArrayBuffer(1),
    });
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    const { bufferSources } = FakeContext.latest;
    audio.setPlaying(true);
    audio.play("goal");
    audio.setPlaying(false);
    expect(bufferSources[0]!.stop).toHaveBeenCalledOnce();
    expect(bufferSources[1]!.stop).not.toHaveBeenCalled();
    expect(bufferSources[2]!.stop).not.toHaveBeenCalled();
    audio.setPlaying(true);
    audio.setMuted(true);
    expect(bufferSources).toHaveLength(4);
    for (const source of bufferSources) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.disconnect).toHaveBeenCalledOnce();
    }
    audio.setMuted(false);
    expect(bufferSources).toHaveLength(5);
    expect(bufferSources[4]!.loop).toBe(true);
    audio.play("goal");
    audio.dispose();
    for (const source of bufferSources.slice(4)) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.disconnect).toHaveBeenCalledOnce();
    }
  });
});
