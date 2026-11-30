import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { buildGhostTrack, ghostTracks } from "./ai/ghost.ts";
import { theoryRecord } from "./ai/theory-records.ts";
import { NEUTRAL_INPUTS, STEP_S } from "./body.ts";
import { STATION_COURSE } from "./course.ts";
import { demoGait } from "./demo.ts";
import { createGame } from "./game.ts";
import type { SimOptions } from "./sim.ts";
import type { SupportState } from "./support.ts";
import type { View } from "./view.ts";

// 作った Sim に渡したオプションを、作った順に残す
const created = vi.hoisted(() => [] as (SimOptions | undefined)[]);

vi.mock("./sim.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("./sim.ts")>();
  class RecordedSim extends original.Sim {
    constructor(options?: SimOptions) {
      super(options);
      created.push(options);
    }
  }
  return { ...original, Sim: RecordedSim };
});

// 描画（PixiJS）は使わない。フレームはテストが進める。
// 本物の View の形で作るので、View にメソッドが増えたら、ここが型エラーになる
let frame: ((dtSec: number) => void) | undefined;
// render に渡した影の胴の x。影がいないフレームは undefined
const rendered: (number | undefined)[] = [];
vi.mock("./view.ts", () => {
  const createView: typeof import("./view.ts").createView = async () => {
    let speech: string | undefined;
    let support: SupportState = "none";
    const view: View = {
      setScene() {},
      onFrame(callback) {
        frame = callback;
      },
      setSeats() {},
      setCourse() {},
      setStage() {},
      setExpression() {},
      setSupport(state) {
        support = state;
      },
      get support() {
        return support;
      },
      setSweating() {},
      say(text) {
        speech = text;
      },
      get speech() {
        return speech;
      },
      render(_state, _inputs, _dt, _moment, ghost) {
        rendered.push(ghost ? ghost.poses.torso.x : undefined);
      },
      resetMoments() {},
      sfx: undefined,
      destroy() {},
    };
    return view;
  };
  return { createView };
});

beforeEach(() => {
  created.length = 0;
  frame = undefined;
  rendered.length = 0;
  // 開発のときだけ書く、自動の確認用の値の置き場。Rapier も window から時計などを読むので、空のものにはしない
  vi.stubGlobal("window", globalThis);
});
afterEach(() => {
  delete (globalThis as { __funyaojiGame?: unknown }).__funyaojiGame;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("ロビーの練習のあとにハードで始め、もう一度でも、ハードの物理で走る", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    game.practice("hard");
    frame?.(1 / 60);
    expect(window.__funyaojiGame?.support).toBe("none");
    game.reset("hard");
    expect(window.__funyaojiGame?.support).toBe("attached");
    // カウントダウンの「1」で切る
    game.cutSupport();
    expect(window.__funyaojiGame?.support).toBe("cut");
    game.start();
    expect(window.__funyaojiGame?.support).toBe("cut");
    frame?.(1 / 60);
    // もう一度。切りそこねても、始めたら切る
    game.reset("hard");
    expect(window.__funyaojiGame?.support).toBe("attached");
    game.start();
    expect(window.__funyaojiGame?.support).toBe("cut");
    frame?.(1 / 60);
    // 最初の1つは createGame が作る、まだ使わない Sim
    expect(created.slice(1)).toEqual([
      { practice: true, hard: true },
      { hard: true },
      { hard: true },
    ]);
  } finally {
    game.destroy();
  }
});

test("ノーマルと障害物には、支え糸を出さない", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    for (const mode of ["normal", "obstacle"] as const) {
      game.practice(mode);
      frame?.(1 / 60);
      expect(window.__funyaojiGame?.support).toBe("none");
      game.reset(mode);
      game.cutSupport();
      expect(window.__funyaojiGame?.support).toBe("none");
      game.start();
      frame?.(1 / 60);
      expect(window.__funyaojiGame?.support).toBe("none");
    }
  } finally {
    game.destroy();
  }
});

test("ロビーの練習は、渡したモードの物理で吊る", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    game.practice("normal");
    frame?.(1 / 60);
    game.practice("hard");
    frame?.(1 / 60);
    game.practice("normal");
    expect(created.slice(1).map((o) => [o?.practice, o?.hard ?? false])).toEqual([
      [true, false],
      [true, true],
      [true, false],
    ]);
  } finally {
    game.destroy();
  }
});

test("ノーマルで始めると、ハードの物理を使わない", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    game.reset("hard");
    game.reset("normal");
    expect(created.at(-1)?.hard ?? false).toBe(false);
  } finally {
    game.destroy();
  }
});

test.each(["そのまま", "やり直し", "切断"])(
  "後ろに転んでからの演出と結果（%s）",
  async (action) => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const inputs = { ...NEUTRAL_INPUTS };
    const onImpact = vi.fn();
    const onEnd = vi.fn();
    const game = await createGame({ container: {} as HTMLElement, inputs, onImpact, onEnd });
    try {
      game.reset("hard");
      game.start();
      for (let i = 0; i < 300 && onImpact.mock.calls.length === 0; i++) {
        Object.assign(inputs, demoGait(i / 60));
        now = ((i + 1) * 1000) / 60;
        frame?.(1 / 60);
      }
      expect(onImpact.mock.calls).toEqual([["fell"]]);
      expect(window.__funyaojiGame?.distanceM).toBeLessThan(0);
      expect(window.__funyaojiGame?.moment).toBe("hitstop");
      expect(window.__funyaojiGame?.speech).toBeUndefined();
      expect(onEnd).not.toHaveBeenCalled();

      const impactAt = now;
      now = impactAt + 500;
      frame?.(1 / 60);
      expect(window.__funyaojiGame?.speech).toBe("アキレス腱がー！");
      expect(window.__funyaojiGame?.scene).toBe("playing");
      expect(onEnd).not.toHaveBeenCalled();

      if (action === "やり直し") game.reset("normal");
      if (action === "切断") expect(game.stop({ showResult: true })).toBe(0);
      now = impactAt + 901;
      frame?.(1 / 60);
      if (action === "そのまま") {
        // 後ろに倒れても距離は 0 にそろえ、吹き出しと同じセリフを渡す
        expect(onEnd.mock.calls).toEqual([[{ outcome: "fell", distanceM: 0 }, "アキレス腱がー！"]]);
        expect(window.__funyaojiGame?.scene).toBe("result");
      } else {
        expect(window.__funyaojiGame?.speech).toBeUndefined();
        expect(onEnd).not.toHaveBeenCalled();
      }
      frame?.(1 / 60);
      expect(onEnd).toHaveBeenCalledTimes(action === "そのまま" ? 1 : 0);
    } finally {
      game.destroy();
    }
  },
);

test("ゴールでは同じフレームで知らせ、FINISH の間はプレイ中の表示を残す", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const inputs = { ...NEUTRAL_INPUTS };
  const onEnd = vi.fn();
  const onImpact = vi.fn();
  const game = await createGame({ container: {} as HTMLElement, inputs, onEnd, onImpact });
  try {
    game.reset("normal");
    game.start();
    for (let i = 0; i < 1200 && onEnd.mock.calls.length === 0; i++) {
      const physicsSec = (window.__funyaojiGame?.elapsedMs ?? 0) / 1000;
      Object.assign(inputs, demoGait(physicsSec));
      now = ((i + 1) * 1000) / 60;
      frame?.(1 / 60);
    }

    expect(onImpact).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(
      {
        outcome: "goal",
        distanceM: expect.any(Number),
        timeMs: Math.round(window.__funyaojiGame!.elapsedMs),
      },
      undefined,
    );
    expect(window.__funyaojiGame).toMatchObject({ scene: "playing", moment: "goal" });
    expect(window.__funyaojiGame?.speech).toBeUndefined();
    game.stop({ showResult: true });
    frame?.(1 / 60);
    expect(window.__funyaojiGame).toMatchObject({ scene: "result", moment: "goal" });
    expect(onEnd).toHaveBeenCalledOnce();
  } finally {
    game.destroy();
  }
});

test("座り込みは、終わった瞬間に sat を知らせ、結果も sat にする", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  // 全部の関節を 1 にすると、後ろへ下がりながら座り込む（物理で確かめた押し方）
  const inputs = { rightHip: 1, leftHip: 1, rightKnee: 1, leftKnee: 1 };
  const onImpact = vi.fn();
  const onEnd = vi.fn();
  const game = await createGame({ container: {} as HTMLElement, inputs, onImpact, onEnd });
  try {
    game.reset("normal");
    game.start();
    for (let i = 0; i < 600 && onImpact.mock.calls.length === 0; i++) {
      now = ((i + 1) * 1000) / 60;
      frame?.(1 / 60);
    }
    expect(onImpact.mock.calls).toEqual([["sat"]]);
    expect(window.__funyaojiGame?.distanceM).toBeLessThan(0);
    now += 901;
    frame?.(1 / 60);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ outcome: "sat", distanceM: 0 }, "膝がー！");
  } finally {
    game.destroy();
  }
});

test("駅では練習を平地で行い、本番で駅のコースを使う", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    game.practice("station");
    frame?.(1 / 60);
    expect(window.__funyaojiGame?.stage).toBe("station");
    game.reset("station");
    expect(created.slice(1)).toEqual([{ practice: true }, { course: STATION_COURSE }]);
  } finally {
    game.destroy();
  }
});

test("駅では、座り込みとゴールで駅のセリフを言う", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const inputs = { rightHip: 1, leftHip: 1, rightKnee: 1, leftKnee: 1 };
  const onImpact = vi.fn();
  const onEnd = vi.fn();
  const game = await createGame({ container: {} as HTMLElement, inputs, onImpact, onEnd });
  try {
    game.reset("station");
    game.start();
    for (let i = 0; i < 600 && onImpact.mock.calls.length === 0; i++) {
      now = ((i + 1) * 1000) / 60;
      frame?.(1 / 60);
    }
    now += 901;
    frame?.(1 / 60);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ outcome: "sat", distanceM: 0 }, "もう走れん…");

    // 校庭のゴールでは吹き出しを出さないが、駅では扉が閉まる中から言う
    onEnd.mockClear();
    game.reset("station");
    game.start();
    for (let i = 0; i < 2400 && onEnd.mock.calls.length === 0; i++) {
      Object.assign(inputs, demoGait((window.__funyaojiGame?.elapsedMs ?? 0) / 1000));
      now += 1000 / 60;
      frame?.(1 / 60);
    }
    expect(onEnd.mock.calls[0]?.[0]).toMatchObject({ outcome: "goal" });
    expect(onEnd.mock.calls[0]?.[1]).toBe("セーフ！");
    expect(window.__funyaojiGame?.speech).toBe("セーフ！");
  } finally {
    game.destroy();
  }
});

test.each([30, 60, 144, "変動"] as const)(
  "AI の影は、自分の物理と同じ刻みだけ進む（%s fps。タブを戻したときの大きな間隔も）",
  async (fps) => {
    const ghostGoals: number[] = [];
    const game = await createGame({
      container: {} as HTMLElement,
      inputs: { ...NEUTRAL_INPUTS },
      onEnd() {},
      onGhostGoal: (timeMs) => ghostGoals.push(timeMs),
    });
    const track = ghostTracks(theoryRecord).track("normal")!;
    const pose = track.poseAt(0, {} as Parameters<typeof track.poseAt>[1]);
    let seed = 7;
    try {
      game.reset("normal", undefined, track);
      // カウントダウンの間は、スタートの姿勢で待つ
      frame?.(1 / 60);
      expect(rendered.at(-1)).toBe(pose.torso.x);
      game.start();
      for (let i = 0; i < 2_000 && ghostGoals.length === 0; i++) {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
        const dt =
          fps === "変動"
            ? i % 41 === 0
              ? 2 // タブを戻したとき
              : 1 / 144 + (seed / 2 ** 32) * (1 / 30 - 1 / 144)
            : 1 / fps;
        frame?.(dt);
        const { elapsedMs, ghostDistanceM } = game.hud();
        const step = Math.round(elapsedMs / 1000 / STEP_S);
        expect(rendered.at(-1)).toBe(track.poseAt(step, pose).torso.x);
        expect(ghostDistanceM).toBe(track.distanceAt(step));
      }
      expect(ghostGoals).toEqual([theoryRecord("normal")!.timeMs]);
      // 止めたら、影もその場で止まる
      game.stop();
      const stoppedAt = rendered.at(-1);
      frame?.(1 / 60);
      expect(rendered.at(-1)).toBe(stoppedAt);
      // 練習（ロビー）に戻ると、影は出さない
      game.practice("normal");
      frame?.(1 / 60);
      expect(rendered.at(-1)).toBeUndefined();
    } finally {
      game.destroy();
    }
  },
);

test("見本の再生と一緒に影を渡しても、見本の間は影を出さない", async () => {
  const game = await createGame({
    container: {} as HTMLElement,
    inputs: { ...NEUTRAL_INPUTS },
    onEnd() {},
  });
  try {
    const { RecordPlayback } = await import("./ai/playback.ts");
    const record = theoryRecord("normal")!;
    game.reset("normal", new RecordPlayback(record), buildGhostTrack(record));
    frame?.(1 / 60);
    expect(rendered.at(-1)).toBeUndefined();
  } finally {
    game.destroy();
  }
});

test("転倒の止まる演出の間は、AI の影も止まり、明けたら続きから進む", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const inputs = { ...NEUTRAL_INPUTS };
  const onImpact = vi.fn();
  const game = await createGame({ container: {} as HTMLElement, inputs, onImpact, onEnd() {} });
  const track = ghostTracks(theoryRecord).track("hard")!;
  const pose = track.poseAt(0, {} as Parameters<typeof track.poseAt>[1]);
  // 描いた影の胴の x から、影が何刻み目にいるかを引く
  const stepOf = (x: number | undefined) => {
    for (let step = 0; step <= track.lastStep; step++) {
      if (track.poseAt(step, pose).torso.x === x) return step;
    }
    throw new Error("影の姿勢が列に無い");
  };
  try {
    game.reset("hard", undefined, track);
    game.start();
    for (let i = 0; i < 300 && onImpact.mock.calls.length === 0; i++) {
      Object.assign(inputs, demoGait(i / 60));
      now = ((i + 1) * 1000) / 60;
      frame?.(1 / 60);
    }
    expect(window.__funyaojiGame?.moment).toBe("hitstop");
    const impactStep = stepOf(rendered.at(-1));
    expect(impactStep).toBe(Math.round(game.hud().elapsedMs / 1000 / STEP_S));
    const impactAt = now;
    // 止まる演出（120ms）の間
    for (let t = 1000 / 60; t < 120; t += 1000 / 60) {
      now = impactAt + t;
      frame?.(1 / 60);
    }
    // 明けた最初のフレームは、1フレーム（1/60 秒 ＝ 4刻み）だけ進む
    now = impactAt + 125;
    frame?.(1 / 60);
    expect(window.__funyaojiGame?.moment).toBe("sfx");
    expect(stepOf(rendered.at(-1))).toBe(impactStep + 4);
  } finally {
    game.destroy();
  }
});
