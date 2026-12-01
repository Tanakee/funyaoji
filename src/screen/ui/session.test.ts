import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createRoom,
  fetchRankings,
  fetchSoloRankings,
  finishSoloPlay,
  startSoloPlay,
} from "../../net/api.ts";
import { RANKING_PERIODS, type RankingBoard, type SoloInputLog } from "../../shared/api.ts";
import type { ConnectionState, Latency, ScreenReceived, ScreenSent } from "../../net/client.ts";
import { BANNED_SUBSTRINGS } from "../../shared/banned-words.ts";
import { GO_DISPLAY_MS } from "../../shared/countdown.ts";
import { JOINTS, type Joint, type Mode } from "../../shared/messages.ts";
import { GhostTrack } from "../game/ai/ghost.ts";
import { RecordPlayback } from "../game/ai/playback.ts";
import { theoryRecord } from "../game/ai/theory-records.ts";
import { NEUTRAL_INPUTS } from "../game/body.ts";
import type { Game, GameOptions, JointInputs } from "../game/types.ts";
import { DEFAULT_VOLUME, type ScreenAudio } from "./audio.ts";
import { STATION_DEPARTURE_DELAY_MS } from "../game/station-motion.ts";
import { parseResultMock } from "./resultMock.ts";
import { USAGE_FLUSH_MS, USAGE_STORAGE_KEY } from "./usage.ts";
import {
  formatAutoTeamName,
  HOWTO_AUTO_ADVANCE_MS,
  keyboardDrives,
  RECONNECT_WAIT_MS,
  ScreenSession,
  seatsOf,
  soloViewOptions,
  type ScreenView,
} from "./session.ts";
import { SOLO_PORTRAIT_FRAMING } from "../game/camera.ts";

const sent: ScreenSent[] = [];
const soloInputs: SoloInputLog = { hz: 240, joints: [...JOINTS], steps: [[0, 0, 0, 0, 0]] };
const soloEntry = { id: 1, rank: 1, teamName: "走者A", timeMs: 8_000, createdAt: 1 };
/** session.ts の FINISH_MS */
const FINISH_MS = 2_000;
const FOUR: Joint[] = ["rightHip", "leftHip", "rightKnee", "leftKnee"];
const connections: {
  roomCode: string;
  handlers: typeof handlers;
  sent: ScreenSent[];
  closed: boolean;
}[] = [];
let connectionOpen = true;
let handlers: {
  onMessage: (m: ScreenReceived) => void;
  onStateChange?: (s: unknown) => void;
  onLatency: (latency: Partial<Record<Joint, Latency>>) => void;
};
let game: GameOptions;
const calls: string[] = [];
/** game.reset() に渡したモード */
const resetModes: Mode[] = [];
const reset = vi.fn<Game["reset"]>((mode) => {
  calls.push("reset");
  resetModes.push(mode);
});
/** game.practice() に渡したモード */
const practiceModes: Mode[] = [];
const setSeats = vi.fn<Game["setSeats"]>();
const cutSupport = vi.fn<Game["cutSupport"]>();
const throwBall = vi.fn<Game["throwBall"]>(() => true);
let stopDistance = 3.2;
/** game.stop() に渡したもの。結果の画面にするかを見る */
const stopOptions: unknown[] = [];
type Listener = (e: Partial<KeyboardEvent>) => void;
/** window に付いたリスナー。セッションのキー操作と、キーボード操作（keyboard.ts）の両方が付く */
const listeners: Record<string, Listener[]> = {};
let keyboardControls: (joint: Joint) => boolean = () => false;
const pendingFrames = new Map<number, FrameRequestCallback>();
let frameId = 0;
let frameTime = 0;

vi.mock("../../net/api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../net/api.ts")>()),
  createRoom: vi.fn(async () => ({ roomCode: "ABCD", screenToken: "token-ABCD" })),
  fetchRankings: vi.fn(),
  fetchSoloRankings: vi.fn(),
  finishSoloPlay: vi.fn(),
  startSoloPlay: vi.fn(),
}));
vi.mock("../../net/client.ts", () => ({
  connectScreen: (roomCode: string, h: typeof handlers) => {
    handlers = h;
    const record = { roomCode, handlers: h, sent: [] as ScreenSent[], closed: false };
    connections.push(record);
    return {
      send: (m: ScreenSent) => {
        if (!connectionOpen || record.closed) return false;
        record.sent.push(m);
        return sent.push(m) > 0;
      },
      close() {
        record.closed = true;
        h.onStateChange?.({ status: "closed", code: 1000, reason: "" });
      },
      get state(): ConnectionState {
        return record.closed ? { status: "closed", code: 1000, reason: "" } : { status: "open" };
      },
    };
  },
}));
vi.mock("../game/index.ts", async () => {
  const { NEUTRAL_INPUTS } = await import("../game/body.ts");
  const { demoGait } = await import("../game/demo.ts");
  const { attachKeyboard, KEYBOARD_KEYS } = await import("../game/keyboard.ts");
  return {
    NEUTRAL_INPUTS,
    demoGait,
    KEYBOARD_KEYS,
    // キーボード操作は本物を使い、フレームはテストが進める
    attachKeyboard: (inputs: JointInputs, controls: (joint: Joint) => boolean) => {
      keyboardControls = controls;
      return attachKeyboard(inputs, controls);
    },
    createGame: async (options: GameOptions) => {
      game = options;
      return {
        inputLog: () => soloInputs,
        setSeats,
        reset,
        start() {},
        cutSupport,
        throwBall,
        practice: (mode: Mode) => {
          calls.push("practice");
          practiceModes.push(mode);
        },
        stop: (options?: { showResult?: boolean }) => {
          calls.push("stop");
          stopOptions.push(options);
          return stopDistance;
        },
        hud: () => ({ distanceM: 0, elapsedMs: 0 }),
        perf: () => ({
          fps: 0,
          frameAvgMs: undefined,
          frameMaxMs: undefined,
          callbackAvgMs: undefined,
          stepAvgMs: undefined,
        }),
        destroy() {},
      };
    },
  };
});

function boardsFor(board: RankingBoard) {
  return { day: board, week: board, all: board };
}

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  stopOptions.length = 0;
  connections.length = 0;
  vi.mocked(createRoom)
    .mockReset()
    .mockResolvedValue({ roomCode: "ABCD", screenToken: "token-ABCD" });
  vi.mocked(fetchRankings).mockReset().mockResolvedValue([]);
  vi.mocked(fetchSoloRankings)
    .mockReset()
    .mockImplementation(async (mode, period) => ({ mode, period, rankings: [] }));
  vi.mocked(startSoloPlay).mockReset().mockResolvedValue("play-id");
  vi.mocked(finishSoloPlay)
    .mockReset()
    .mockResolvedValue({
      status: "saved",
      entry: soloEntry,
      boards: boardsFor({ rankings: [soloEntry], entry: soloEntry }),
    });
  calls.length = 0;
  resetModes.length = 0;
  reset.mockClear();
  practiceModes.length = 0;
  setSeats.mockClear();
  cutSupport.mockClear();
  throwBall.mockClear();
  connectionOpen = true;
  keyboardControls = () => false;
  pendingFrames.clear();
  frameId = 0;
  frameTime = 0;
  for (const type of Object.keys(listeners)) delete listeners[type];
  vi.stubGlobal("window", {
    addEventListener: (type: string, f: Listener) => (listeners[type] ??= []).push(f),
    removeEventListener() {},
  });
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
    pendingFrames.set(++frameId, f);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => pendingFrames.delete(id));
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("localStorage", undefined);
  vi.stubGlobal("location", { href: "http://localhost/screen" });
  vi.stubGlobal("HTMLElement", class {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const fire = (type: string, code = "", patch: Partial<KeyboardEvent> = {}) => {
  for (const f of listeners[type] ?? [])
    f({ code, repeat: false, preventDefault() {}, target: null, ...patch });
};
/** キーを押して、すぐ離す */
const press = (code: string) => {
  fire("keydown", code);
  fire("keyup", code);
};
/** キーボード操作を n フレーム（1フレーム 0.1 秒）進める */
const frames = (n: number) => {
  for (let i = 0; i < n; i++) {
    frameTime = Math.max(frameTime, performance.now()) + 100;
    const callbacks = [...pendingFrames.values()];
    pendingFrames.clear();
    for (const callback of callbacks) callback(frameTime);
  }
};
const room = (joints: Joint[]) => handlers.onMessage({ type: "room", roomCode: "ABCD", joints });
const resultSent = () => sent.filter((m) => m.type === "phase" && m.phase === "result");
const inputs = (): JointInputs => game.inputs;
const ready = (joint: Joint) => handlers.onMessage({ type: "ready", joint });

async function goal(timeMs: number) {
  game.onEnd({ outcome: "goal", timeMs, distanceM: 10 });
  await vi.advanceTimersByTimeAsync(FINISH_MS);
}

async function open(audio?: ScreenAudio, teamName = "テスト", debugEnabled = true) {
  const session = new ScreenSession({} as HTMLElement, debugEnabled, audio);
  if (teamName) session.setTeamName(teamName);
  session.open();
  session.begin();
  await vi.advanceTimersByTimeAsync(10);
  handlers.onStateChange?.({ status: "open" });
  return session;
}

it("4人用のスクリーンは、縦向きの描き方（HUD を隠す・切り取り方）を渡さない", async () => {
  const session = await open();
  expect(game.hideHud).toBeUndefined();
  expect(game.framing).toBeUndefined();
  session.dispose();
});

it("stage=station で開くと、デバッグなしでも駅で練習を始める", async () => {
  vi.stubGlobal("location", {
    href: "http://localhost/screen?stage=station",
    search: "?stage=station",
  });
  const session = await open(undefined, "テスト", false);
  expect(session.getSnapshot().mode).toBe("station");
  expect(practiceModes).toEqual(["station"]);
  session.setMode("normal");
  expect(practiceModes).toEqual(["station", "normal"]);
});

it.each([true, false])("はじめる前でも D で運営の表示を開閉する（debug=%s）", (debugEnabled) => {
  const session = new ScreenSession({} as HTMLElement, debugEnabled);
  expect(session.getSnapshot().opsOpen).toBe(false);
  session.open();
  expect(session.getSnapshot().started).toBe(false);

  const target = Object.assign(new HTMLElement(), {
    closest: (selector: string) => (selector.includes("input") ? target : null),
  });
  fire("keydown", "KeyD", { target });
  expect(session.getSnapshot().opsOpen).toBe(false);

  press("KeyD");
  expect(session.getSnapshot().opsOpen).toBe(true);
  fire("keydown", "KeyD", { repeat: true });
  expect(session.getSnapshot().opsOpen).toBe(true);
  press("KeyD");
  expect(session.getSnapshot().opsOpen).toBe(false);
  session.dispose();
});

it("運営の表示を閉じたままでも定期的に保存し、ページを離れるときに差分を足す", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  vi.setSystemTime(new Date("2026-11-29T00:00:00Z"));
  const session = await open();
  expect(session.getSnapshot().opsOpen).toBe(false);
  await vi.advanceTimersByTimeAsync(USAGE_FLUSH_MS);
  expect(session.usageEstimate()).toMatchObject({ tab: 2, today: 2 });
  expect(JSON.parse(values.get(USAGE_STORAGE_KEY)!)).toMatchObject({ requests: 2 });
  const recreation = session.recreateRoom();
  fire("pagehide");
  expect(JSON.parse(values.get(USAGE_STORAGE_KEY)!)).toMatchObject({ requests: 4 });
  session.dispose();
  await recreation;
});

describe("seatsOf", () => {
  const lobby: ScreenView = {
    solo: false,
    soloNameInput: "",
    room: { status: "creating" },
    flow: { kind: "lobby" },
    howtoRemainingSec: undefined,
    joints: [],
    active: [],
    absent: {},
    reserved: {},
    game: "ready",
    loadProgress: 1,
    started: true,
    opsOpen: false,
    debug: { enabled: false, autoplay: false },
    audio: { ready: false, muted: false, unavailable: false, volume: DEFAULT_VOLUME },
    heckles: [],
    balls: true,
    recreation: { status: "idle" },
    speech: undefined,
    ranking: { status: "idle" },
    rankingPeriod: "day",
    teamNameInput: "",
    teamNameError: undefined,
    teamName: undefined,
    teamNameEditing: false,
    mode: "normal",
    input: "tilt",
  };

  it("ロビーでは空席・入力中・入力なし・予約中の各席に部位名を出す", () => {
    expect(
      seatsOf({
        ...lobby,
        joints: ["leftHip", "rightKnee"],
        active: ["leftHip"],
        reserved: { rightHip: 52 },
      }),
    ).toEqual({
      leftKnee: { showName: true, ready: false, moveName: false, state: { kind: "empty" } },
      leftHip: {
        showName: true,
        ready: false,
        moveName: false,
        state: { kind: "joined", active: true },
      },
      rightKnee: {
        showName: true,
        ready: false,
        moveName: false,
        state: { kind: "joined", active: false },
      },
      rightHip: {
        showName: true,
        ready: false,
        moveName: false,
        state: { kind: "reserved", remainingSec: 52 },
      },
    });
  });

  it("プレイ中は開始時の担当の待ち時間を使い、空いている関節にはキーを出す", () => {
    expect(
      seatsOf({
        ...lobby,
        flow: { kind: "playing", players: ["leftHip", "rightHip"] },
        debug: { enabled: true, autoplay: false },
        joints: ["rightHip", "rightKnee"],
        active: ["rightHip"],
        absent: { leftHip: 58 },
        reserved: { leftHip: 18, leftKnee: 40 },
      }),
    ).toEqual({
      leftKnee: {
        showName: false,
        ready: false,
        moveName: false,
        state: { kind: "empty" },
        key: "P",
      },
      leftHip: {
        showName: false,
        ready: false,
        moveName: false,
        state: { kind: "reserved", remainingSec: 58 },
      },
      rightKnee: {
        showName: false,
        ready: false,
        moveName: false,
        state: { kind: "joined", active: false },
      },
      rightHip: {
        showName: false,
        ready: false,
        moveName: false,
        state: { kind: "joined", active: true },
      },
    });
  });

  it("結果では予約の残り時間を出し、部位名とキーを隠す", () => {
    const seats = seatsOf({
      ...lobby,
      flow: { kind: "result", players: ["leftKnee"], result: { outcome: "fell", distanceM: 1 } },
      reserved: { leftKnee: 20 },
    });
    expect(seats.leftKnee).toEqual({
      showName: false,
      ready: false,
      moveName: false,
      state: { kind: "reserved", remainingSec: 20 },
    });
    expect(seats.leftHip).toEqual({
      showName: false,
      ready: false,
      moveName: false,
      state: { kind: "empty" },
    });
  });
});

describe("ScreenSession", () => {
  it("URL の期間を使い、はじめる画面では期間キーを使わない", async () => {
    vi.stubGlobal("location", {
      href: "http://localhost/screen?period=all",
      search: "?period=all",
    });
    const session = new ScreenSession({} as HTMLElement, true);
    session.open();
    press("Digit1");
    expect(session.getSnapshot().rankingPeriod).toBe("all");
    session.begin();
    await vi.advanceTimersByTimeAsync(10);
    handlers.onStateChange?.({ status: "open" });
    const preventDefault = vi.fn();
    fire("keydown", "Numpad2", { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(session.getSnapshot().rankingPeriod).toBe("week");
    press("Enter");
    press("Digit1");
    expect(session.getSnapshot().rankingPeriod).toBe("week");
    session.dispose();
  });

  it("結果で期間キーを押しても、結果の画面に留まる", async () => {
    const mock = parseResultMock("?outcome=goal&rank=57")!;
    const session = new ScreenSession({} as HTMLElement, false, undefined, mock);
    session.open();
    await vi.advanceTimersByTimeAsync(10);
    expect(session.getSnapshot().rankingPeriod).toBe("day");
    press("Digit3");
    expect(session.getSnapshot()).toMatchObject({ flow: { kind: "result" }, rankingPeriod: "all" });
    session.dispose();
  });

  it("結果モックでは通信せず、スタートラインで結果の絵を出す", async () => {
    const mock = parseResultMock("?outcome=sat&mode=hard")!;
    const session = new ScreenSession({} as HTMLElement, false, undefined, mock);
    session.open();
    await vi.advanceTimersByTimeAsync(10);
    press("Space");
    press("KeyR");
    await session.recreateRoom();
    expect(session.getSnapshot()).toMatchObject({
      started: true,
      game: "ready",
      room: { status: "ready", roomCode: "K7Q2", connection: { status: "open" } },
      flow: { kind: "result", result: mock.result, players: FOUR },
      mode: "hard",
      joints: FOUR,
      teamName: mock.teamName,
      teamNameInput: mock.teamName,
      speech: mock.speech,
      ranking: { status: "ready", boards: mock.boards },
    });
    expect(calls).toEqual(["reset", "stop"]);
    expect(resetModes).toEqual(["hard"]);
    expect(stopOptions).toEqual([{ showResult: true }]);
    expect(createRoom).not.toHaveBeenCalled();
    expect(connections).toHaveLength(0);
    expect(fetchRankings).not.toHaveBeenCalled();
    session.dispose();
  });

  describe("遊び方", () => {
    it("通常のスタートで練習のまま遊び方に入り、空の howto を送る", async () => {
      const session = await open();
      room(FOUR);
      sent.length = 0;
      session.start();

      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "howto", ready: [] },
        howtoRemainingSec: 30,
      });
      expect(sent).toEqual([{ type: "howto", ready: [] }]);
      expect(calls).toEqual(["practice"]);
      session.dispose();
    });

    it("同じ関節の ready は一度だけ反映して送り返し、4人全員でカウントダウンに進む", async () => {
      const session = await open();
      room(FOUR);
      press("Space");
      sent.length = 0;
      ready("rightHip");
      ready("rightHip");

      expect(session.getSnapshot().flow).toEqual({ kind: "howto", ready: ["rightHip"] });
      expect(setSeats.mock.lastCall?.[0].rightHip).toMatchObject({ ready: true, moveName: true });
      expect(sent).toEqual([{ type: "howto", ready: ["rightHip"] }]);
      for (const joint of FOUR.slice(1)) ready(joint);
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "count",
        players: FOUR,
      });
      expect(session.getSnapshot().howtoRemainingSec).toBeUndefined();
      expect(sent.filter((message) => message.type === "phase")).toMatchObject([
        { phase: "playing" },
      ]);
      session.dispose();
    });

    it("残り秒数が変わったときだけ画面を更新し、30秒で4人のカウントダウンに進む", async () => {
      const session = await open();
      room(FOUR);
      press("Space");
      const listener = vi.fn();
      session.subscribe(listener);
      await vi.advanceTimersByTimeAsync(999);
      expect(listener).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(101);
      expect(listener).toHaveBeenCalledOnce();
      expect(session.getSnapshot().howtoRemainingSec).toBe(29);
      await vi.advanceTimersByTimeAsync(HOWTO_AUTO_ADVANCE_MS - 1_101);
      expect(session.getSnapshot().flow.kind).toBe("howto");
      await vi.advanceTimersByTimeAsync(101);
      expect(session.getSnapshot().flow.kind).toBe("countdown");
      session.dispose();
    });

    it("締め切りを過ぎても満員になるまで待ち、そろった時点の担当で進む", async () => {
      const session = await open();
      room(FOUR);
      press("Space");
      ready("rightHip");
      room(FOUR.slice(1));
      expect(setSeats.mock.lastCall?.[0].rightHip).toEqual({
        showName: true,
        moveName: true,
        ready: false,
        state: { kind: "reserved", remainingSec: 10 },
      });
      expect(session.getSnapshot().absent).toEqual({});
      await vi.advanceTimersByTimeAsync(HOWTO_AUTO_ADVANCE_MS + 100);
      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "howto", ready: ["rightHip"] },
        howtoRemainingSec: 0,
      });
      const joints = [...FOUR.slice(1), "rightHip"] satisfies Joint[];
      room(joints);
      expect(session.getSnapshot().flow).toMatchObject({ kind: "countdown", players: joints });
      session.dispose();
    });

    it("Space で飛ばせるのは4人そろっているときだけで、R は遊び方では効かない", async () => {
      const session = await open();
      room(FOUR);
      press("Space");
      room(FOUR.slice(1));
      press("Space");
      expect(session.getSnapshot().flow.kind).toBe("howto");
      room(FOUR);
      press("KeyR");
      expect(session.getSnapshot().flow.kind).toBe("howto");
      press("Space");
      expect(session.getSnapshot().flow.kind).toBe("countdown");
      session.dispose();
    });

    it("サーバーの howto で準備OKを置き換え、同じ一覧をサーバーに送り返す", async () => {
      const session = await open();
      room(FOUR);
      session.start();
      ready("rightHip");
      sent.length = 0;
      handlers.onMessage({ type: "howto", ready: ["leftKnee"] });
      expect(session.getSnapshot().flow).toEqual({ kind: "howto", ready: ["leftKnee"] });
      expect(setSeats.mock.lastCall?.[0].rightHip.ready).toBe(false);
      expect(setSeats.mock.lastCall?.[0].leftKnee.ready).toBe(true);
      // 行き違いでサーバーがスクリーンより古い一覧を保持しても、送り返してそろえる
      expect(sent).toEqual([{ type: "howto", ready: ["leftKnee"] }]);
      session.dispose();
    });

    it("スクリーンがつなぎ直すと準備OKを空にして送り、送り直されたものだけを数える", async () => {
      const session = await open();
      room(FOUR);
      session.start();
      ready("rightHip");

      connectionOpen = false;
      handlers.onStateChange?.({ status: "reconnecting", attempt: 1 });
      await vi.advanceTimersByTimeAsync(HOWTO_AUTO_ADVANCE_MS + 100);
      expect(session.getSnapshot().flow.kind).toBe("howto");
      // 切れている間に rightHip の人が抜け、新しい人が入った。前の人の準備OK を渡さない
      sent.length = 0;
      connectionOpen = true;
      handlers.onStateChange?.({ status: "open" });
      expect(sent).toEqual([
        { type: "team-name", name: "テスト" },
        { type: "howto", ready: [] },
      ]);
      expect(session.getSnapshot().flow).toEqual({ kind: "howto", ready: [] });
      await vi.advanceTimersByTimeAsync(100);
      expect(session.getSnapshot().flow.kind).toBe("howto");
      room(FOUR);
      expect(session.getSnapshot().flow.kind).toBe("countdown");
      session.dispose();
    });

    it("「抜ける」で空いた席の準備OK を外し、サーバーに送る", async () => {
      const session = await open();
      room(FOUR);
      session.start();
      ready("rightHip");
      ready("leftHip");
      sent.length = 0;
      handlers.onMessage({
        type: "room",
        roomCode: "ABCD",
        joints: FOUR.filter((joint) => joint !== "rightHip"),
        vacated: "rightHip",
      });
      expect(session.getSnapshot().flow).toEqual({ kind: "howto", ready: ["leftHip"] });
      expect(sent).toContainEqual({ type: "howto", ready: ["leftHip"] });
      // 新しい人が入っても、準備OK は引き継がない
      room(FOUR);
      expect(setSeats.mock.lastCall?.[0].rightHip.ready).toBe(false);
      session.dispose();
    });

    it("全員が切断したら、最後の席の予約が切れた時点でロビーに戻る", async () => {
      const session = await open();
      room(FOUR);
      session.start();
      room([]);
      await vi.advanceTimersByTimeAsync(RECONNECT_WAIT_MS - 1);
      expect(session.getSnapshot().flow.kind).toBe("howto");
      expect(sent.some((message) => message.type === "phase")).toBe(false);
      await vi.advanceTimersByTimeAsync(101);
      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "lobby" },
        reserved: {},
        howtoRemainingSec: undefined,
      });
      expect(sent).toContainEqual({ type: "phase", phase: "lobby", input: "tilt" });
      session.dispose();
    });

    it("全員が抜けて予約がなければすぐにロビーに戻る", async () => {
      const session = await open();
      room(FOUR);
      session.start();
      for (const [i, joint] of FOUR.entries()) {
        handlers.onMessage({
          type: "room",
          roomCode: "ABCD",
          joints: FOUR.slice(i + 1),
          vacated: joint,
        });
      }
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(session.getSnapshot().howtoRemainingSec).toBeUndefined();
      expect(sent).toContainEqual({ type: "phase", phase: "lobby", input: "tilt" });
      session.dispose();
    });

    it("Enter のデバッグ開始と、その後のもう一度や R では遊び方を出さない", async () => {
      const session = await open();
      room(FOUR);
      press("Enter");
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "count",
      });
      await vi.advanceTimersByTimeAsync(3_000);
      game.onEnd({ outcome: "fell", distanceM: 1 });
      session.restart();
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "readyGo",
      });
      await vi.advanceTimersByTimeAsync(1_500);
      press("KeyR");
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "readyGo",
      });
      expect(sent.some((message) => message.type === "howto")).toBe(false);
      session.dispose();
    });

    it("支え糸は、開始の合図の1秒前（「1」を出す時）に切りに行く。もう一度のよーいドンでも同じ", async () => {
      const session = await open();
      room(FOUR);
      press("Enter");
      await vi.advanceTimersByTimeAsync(1_999);
      expect(cutSupport).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(cutSupport).toHaveBeenCalledTimes(1);
      expect(session.getSnapshot().flow).toMatchObject({ kind: "countdown", step: { label: "1" } });
      await vi.advanceTimersByTimeAsync(1_000);
      game.onEnd({ outcome: "fell", distanceM: 1 });
      session.restart();
      await vi.advanceTimersByTimeAsync(499);
      expect(cutSupport).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(cutSupport).toHaveBeenCalledTimes(2);
      session.dispose();
    });

    it("カウントダウンをやり直すと、前の支え糸を切る予約を残さない", async () => {
      const session = await open();
      room(FOUR);
      press("Enter");
      await vi.advanceTimersByTimeAsync(1_500);
      press("KeyR");
      await vi.advanceTimersByTimeAsync(499);
      expect(cutSupport).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(cutSupport).toHaveBeenCalledTimes(1);
      session.dispose();
    });
  });

  it("「抜ける」で空いた席（vacated）は予約中にせず、すぐ空席にする", async () => {
    const session = await open();
    await vi.advanceTimersByTimeAsync(90);
    room(["leftKnee", "rightHip"]);
    handlers.onMessage({
      type: "room",
      roomCode: "ABCD",
      joints: ["rightHip"],
      vacated: "leftKnee",
    });
    expect(session.getSnapshot().reserved).toEqual({});
    expect(setSeats.mock.lastCall?.[0].leftKnee.state).toEqual({ kind: "empty" });
    room([]);
    expect(session.getSnapshot().reserved).toEqual({ rightHip: 10 });
    session.dispose();
  });

  it("ロビーで抜けた席は予約中になり、10秒で空席に戻る", async () => {
    const session = await open();
    await vi.advanceTimersByTimeAsync(90);
    room(["leftKnee"]);
    room([]);
    expect(session.getSnapshot().reserved).toEqual({ leftKnee: 10 });
    expect(setSeats.mock.lastCall?.[0].leftKnee.state).toEqual({
      kind: "reserved",
      remainingSec: 10,
    });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(session.getSnapshot().reserved).toEqual({ leftKnee: 1 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.getSnapshot().reserved).toEqual({});
    expect(setSeats.mock.lastCall?.[0].leftKnee.state).toEqual({ kind: "empty" });
    session.dispose();
  });

  it("席はゲームの作成時に渡し、接続状態や入力状態が変わったときだけ更新する", async () => {
    const session = await open();
    expect(setSeats).toHaveBeenCalledOnce();
    room(["leftKnee"]);
    room(["leftKnee"]);
    expect(setSeats).toHaveBeenCalledTimes(2);
    handlers.onMessage({ type: "tilt", joint: "leftKnee", seq: 1, angle: 45 });
    expect(setSeats).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(setSeats.mock.lastCall?.[0].leftKnee.state).toEqual({ kind: "joined", active: true });
    session.dispose();
  });

  it("操作方法はロビーでだけ変えられ、phase でスマホに知らせ、ランキングも分ける", async () => {
    const session = await open();
    session.setInputMethod("camera");
    expect(session.getSnapshot().input).toBe("camera");
    // phase のすぐあとに status も送り直す
    expect(sent.filter((m) => m.type === "phase").at(-1)).toEqual({
      type: "phase",
      phase: "lobby",
      input: "camera",
    });
    press("Enter");
    expect(sent.find((m) => m.type === "phase" && m.phase === "playing")).toMatchObject({
      input: "camera",
    });
    // プレイ中は変えられない
    session.setInputMethod("tilt");
    expect(session.getSnapshot().input).toBe("camera");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(resultSent()).toEqual([
      { type: "phase", phase: "result", result: { outcome: "goal", distanceM: 10, timeMs: 4000 } },
    ]);
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    expect(fetchRankings).not.toHaveBeenCalled();
    session.dispose();
  });

  it("モードは初期値がノーマルで、ロビーでだけ変えられ、ゲームと phase とランキングに届く", async () => {
    const session = await open();
    expect(session.getSnapshot().mode).toBe("normal");
    session.setMode("hard");
    expect(session.getSnapshot().mode).toBe("hard");
    // ロビーの phase には載せない
    expect(sent.some((m) => m.type === "phase")).toBe(false);
    press("Enter");
    expect(resetModes).toEqual(["hard"]);
    expect(sent.find((m) => m.type === "phase" && m.phase === "playing")).toMatchObject({
      mode: "hard",
      input: "tilt",
    });
    // プレイ中は変えられない
    session.setMode("normal");
    expect(session.getSnapshot().mode).toBe("hard");
    // やり直しも同じモード
    session.restart();
    expect(resetModes).toEqual(["hard", "hard"]);
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(sent.filter((m) => m.type === "phase" && m.phase === "playing").at(-1)).toMatchObject({
      mode: "hard",
      input: "tilt",
    });
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    // 結果でも変えられない
    session.setMode("normal");
    expect(session.getSnapshot().mode).toBe("hard");
    session.dispose();
  });

  it("ロビーの ↑ ↓ で種目、← → で難しさを変え、端では止まる。ロビーのほかでは変わらない", async () => {
    const session = await open();
    press("ArrowRight");
    expect(session.getSnapshot().mode).toBe("hard");
    press("ArrowRight");
    expect(session.getSnapshot().mode).toBe("hard");
    press("ArrowUp");
    expect(session.getSnapshot().mode).toBe("hard");
    // 障害物競走はノーマルだけ。もっとふにゃふにゃには移らない
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("obstacle");
    press("ArrowRight");
    expect(session.getSnapshot().mode).toBe("obstacle");
    // 番外の駆け込み乗車が下の端。ノーマルだけ
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("station");
    press("ArrowRight");
    expect(session.getSnapshot().mode).toBe("station");
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("station");
    press("ArrowUp");
    expect(session.getSnapshot().mode).toBe("obstacle");
    // 10m走に戻ると、札に出ていたノーマルのまま
    press("ArrowUp");
    expect(session.getSnapshot().mode).toBe("normal");
    press("ArrowRight");
    press("ArrowLeft");
    expect(session.getSnapshot().mode).toBe("normal");
    press("ArrowDown");
    press("Enter");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    for (const code of ["ArrowUp", "ArrowLeft", "ArrowRight"]) press(code);
    expect(session.getSnapshot().mode).toBe("obstacle");
    session.dispose();
  });

  it("結果の画面の ↑ ↓ ← → は、同じ4人のままロビーに戻って札を変える。次のスタートは新しい種目で遊び方から", async () => {
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "fell", distanceM: 1 });
    expect(session.getSnapshot().flow.kind).toBe("result");

    press("ArrowDown");
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().mode).toBe("obstacle");
    expect(session.getSnapshot().joints).toHaveLength(4);
    press("Space");
    expect(session.getSnapshot().flow.kind).toBe("howto");
    session.dispose();
  });

  it("結果の画面の「種目を変える」は、札を変えずにロビーに戻る。結果のほかでは何もしない", async () => {
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    session.backToLobby();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    session.backToLobby();
    expect(session.getSnapshot().flow.kind).not.toBe("lobby");
    game.onEnd({ outcome: "fell", distanceM: 1 });
    session.backToLobby();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().mode).toBe("normal");
    expect(session.getSnapshot().joints).toHaveLength(4);
    session.dispose();
  });

  it("札のクリックの種目と難しさ。同じ種目を選び直しても難しさは変えず、障害物競走ではもっとふにゃふにゃを選べない", async () => {
    const session = await open();
    session.setDifficulty("floppy");
    expect(session.getSnapshot().mode).toBe("hard");
    session.setCourse("dash");
    expect(session.getSnapshot().mode).toBe("hard");
    session.setCourse("obstacle");
    expect(session.getSnapshot().mode).toBe("obstacle");
    session.setDifficulty("floppy");
    expect(session.getSnapshot().mode).toBe("obstacle");
    session.setCourse("station");
    expect(session.getSnapshot().mode).toBe("station");
    session.setDifficulty("floppy");
    expect(session.getSnapshot().mode).toBe("station");
    session.setCourse("dash");
    expect(session.getSnapshot().mode).toBe("normal");
    session.dispose();
  });

  it("「はじめる」を押す前は、↑ ↓ ← → で種目と難しさを変えない", async () => {
    const session = new ScreenSession({} as HTMLElement, true);
    session.open();
    await vi.advanceTimersByTimeAsync(10);
    handlers.onStateChange?.({ status: "open" });
    press("ArrowRight");
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("normal");
    const slider = Object.assign(new HTMLElement(), {
      closest: (selector: string) => (selector.includes("input") ? slider : null),
    });
    const mute = Object.assign(new HTMLElement(), {
      closest: (selector: string) => (selector === "button" ? mute : null),
    });
    const start = vi.spyOn(session, "start");
    const preventDefault = vi.fn();
    fire("keydown", "ArrowRight", { target: slider, preventDefault });
    fire("keydown", "Space", { target: mute, preventDefault });
    expect(session.getSnapshot().mode).toBe("normal");
    expect(start).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    session.begin();
    press("ArrowRight");
    expect(session.getSnapshot().mode).toBe("hard");
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("obstacle");
    session.dispose();
  });

  it("「出場チーム」の欄で ↑ ↓ ← → を押しても、種目と難しさを変えず、カーソルの移動を止めない", async () => {
    const session = await open();
    room(["rightHip"]);
    session.beginTeamNameEdit();
    const target = Object.assign(new HTMLElement(), {
      id: "team-name",
      tagName: "INPUT",
      closest: (selector: string) => (selector.includes("input") ? target : null),
    });
    const preventDefault = vi.fn();
    for (const code of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      fire("keydown", code, { target, preventDefault });
      expect(session.getSnapshot().mode).toBe("normal");
    }
    expect(preventDefault).not.toHaveBeenCalled();
    session.dispose();
  });

  it("つながっていないときに変えた操作方法は、つながったときに送り直す", async () => {
    const session = await open();
    connectionOpen = false;
    handlers.onStateChange?.({ status: "reconnecting", attempt: 1 });
    session.setInputMethod("camera");
    expect(sent.some((m) => m.type === "phase")).toBe(false);
    connectionOpen = true;
    handlers.onStateChange?.({ status: "open" });
    expect(sent.filter((m) => m.type === "phase")).toEqual([
      { type: "phase", phase: "lobby", input: "camera" },
    ]);
    // 届いたあとは、つなぎ直しても送らない
    handlers.onStateChange?.({ status: "open" });
    expect(sent.filter((m) => m.type === "phase")).toHaveLength(1);
    session.dispose();
  });

  it("ロビーでゲームができると練習を始め、スマホの傾きを受け取る", async () => {
    const session = await open();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(calls).toEqual(["practice"]);
    room(["rightHip"]);
    handlers.onMessage({ type: "tilt", joint: "rightHip", seq: 1, angle: 90 });
    expect(inputs().rightHip).toBe(1);
    session.dispose();
  });

  it("スタートで姿勢を戻し、結果からロビーへ戻ると練習を始める", async () => {
    const { NEUTRAL_INPUTS } = await import("../game/body.ts");
    const session = await open();
    room(["rightHip", "leftKnee"]);
    press("Enter");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(calls).toEqual(["practice", "reset"]);
    await vi.advanceTimersByTimeAsync(3000);
    fire("keydown", "KeyW");
    frames(1);
    fire("keyup", "KeyW");
    expect(inputs().leftHip).toBeGreaterThan(NEUTRAL_INPUTS.leftHip);
    handlers.onMessage({ type: "tilt", joint: "rightHip", seq: 1, angle: 90 });
    game.onEnd({ outcome: "fell", distanceM: 1 });
    expect(session.getSnapshot().flow.kind).toBe("result");
    room(["rightHip"]);

    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(calls).toEqual(["practice", "reset", "practice"]);
    expect(inputs()).toEqual({ ...NEUTRAL_INPUTS, rightHip: 1 });
    session.dispose();
  });

  it("つなぎ直しを待つ関節があるままロビーに戻っても、その関節は立った姿勢の入力に戻る", async () => {
    const { NEUTRAL_INPUTS } = await import("../game/body.ts");
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    press("Space");
    press("Space");
    await vi.advanceTimersByTimeAsync(3000);
    room(["leftHip", "rightKnee", "leftKnee"]);
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    await vi.advanceTimersByTimeAsync(2000);
    expect(inputs().rightHip).toBe(NEUTRAL_INPUTS.rightHip);
    session.dispose();
  });

  describe("スマホからの開始・やり直し", () => {
    const four: Joint[] = ["rightHip", "leftHip", "rightKnee", "leftKnee"];
    const three = four.slice(0, 3);
    const start = () => handlers.onMessage({ type: "start", joint: "rightHip" });
    const retry = (joint: Joint = "rightHip") => handlers.onMessage({ type: "retry", joint });
    const phases = () => sent.filter((message) => message.type === "phase");
    const playing = { type: "phase", phase: "playing", mode: "normal", input: "tilt" };

    it("4人いるロビーで start を受け取ると遊び方に入り、続けて届く start は無視する", async () => {
      const session = await open();
      room(four);
      start();
      start();
      expect(session.getSnapshot().flow).toEqual({ kind: "howto", ready: [] });
      expect(sent.filter((message) => message.type === "howto")).toEqual([
        { type: "howto", ready: [] },
      ]);
      expect(phases()).toEqual([]);
      for (const joint of four) ready(joint);
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "count",
        players: four,
      });
      expect(phases()).toMatchObject([playing]);
      session.dispose();
    });

    it("3人のロビーでは start を無視する", async () => {
      const session = await open();
      room(three);
      start();
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(phases()).toEqual([]);
      session.dispose();
    });

    it("スクリーンがつなぎ直している間は start を無視する", async () => {
      const session = await open();
      room(four);
      handlers.onStateChange?.({ status: "reconnecting" });
      start();
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(phases()).toEqual([]);
      session.dispose();
    });

    it("4人いる結果で retry が連続して届いても、一度だけカウントダウンを始める", async () => {
      const session = await open();
      room(four);
      press("Space");
      press("Space");
      await vi.advanceTimersByTimeAsync(3000);
      game.onEnd({ outcome: "fell", distanceM: 1 });
      sent.length = 0;
      expect(session.getSnapshot().flow.kind).toBe("result");

      start();
      expect(session.getSnapshot().flow.kind).toBe("result");
      expect(phases()).toEqual([]);
      retry();
      retry("leftHip");
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        countdownKind: "readyGo",
        players: four,
      });
      expect(phases()).toMatchObject([playing]);
      session.dispose();
    });

    it("3人でデバッグプレイを終えた結果では retry を無視する", async () => {
      const session = await open();
      room(three);
      press("Enter");
      await vi.advanceTimersByTimeAsync(3000);
      game.onEnd({ outcome: "fell", distanceM: 1 });
      sent.length = 0;
      retry();
      expect(session.getSnapshot().flow.kind).toBe("result");
      expect(phases()).toEqual([]);
      session.dispose();
    });

    it("ロビー・遊び方・カウントダウン・プレイ中は retry を無視する", async () => {
      const session = await open();
      room(four);
      retry();
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(phases()).toEqual([]);

      press("Space");
      retry();
      expect(session.getSnapshot().flow.kind).toBe("howto");
      press("Space");
      await vi.advanceTimersByTimeAsync(1000);
      retry();
      expect(session.getSnapshot().flow).toMatchObject({ kind: "countdown", step: { label: "2" } });
      await vi.advanceTimersByTimeAsync(2000);
      retry();
      expect(session.getSnapshot().flow.kind).toBe("playing");
      expect(phases()).toMatchObject([playing]);
      session.dispose();
    });
  });

  it("不正な名前では、Space と Enter とボタンから開始できない", async () => {
    const session = await open(undefined, "");
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    expect(session.getSnapshot().teamNameError).toBeUndefined();
    // 使えない言葉に当たる名前は、言葉をそのままの形で書かず、一覧の言葉の字の間に空白を挟んで作る
    const banned = Array.from(BANNED_SUBSTRINGS[0]).join(" ");
    for (const name of ["\u200b", "あ".repeat(11), "名前\n改行", banned]) {
      session.setTeamName(name);
      press("Space");
      press("Enter");
      session.start();
      session.startDebug();
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(session.getSnapshot().teamNameError).toBeDefined();
    }
    session.setTeamName("  ＡＢＣ  ");
    press("Space");
    expect(session.getSnapshot().flow.kind).toBe("howto");
    expect(session.getSnapshot().teamNameError).toBeUndefined();
    expect(session.getSnapshot().teamName).toBe("ABC");
    session.dispose();
  });

  it("空白だけの名前では、開始が成立したときだけ番号を使い、ロビーに戻ると次の番号を使う", async () => {
    const session = await open(undefined, "");
    session.setTeamName("　 ");
    expect(session.getSnapshot().teamNameError).toBeUndefined();
    press("Space");
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().teamName).toBeUndefined();

    room(FOUR);
    handlers.onMessage({ type: "start", joint: "leftHip" });
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "howto" },
      teamName: "町内会チーム 1号",
      teamNameInput: "",
    });
    press("Space");
    press("KeyR");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");

    // スクリーンがつなぎ直してロビーに戻っても、1人が交代しても、同じチームとして名前を残す
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");
    handlers.onMessage({
      type: "room",
      roomCode: "ABCD",
      joints: ["rightHip", "leftHip", "rightKnee"],
      vacated: "leftKnee",
    });
    room(FOUR);
    press("Space");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");

    // 全員が抜けたら次のチーム
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    for (const joint of FOUR) {
      const rest = session.getSnapshot().joints.filter((j) => j !== joint);
      handlers.onMessage({ type: "room", roomCode: "ABCD", joints: rest, vacated: joint });
    }
    expect(session.getSnapshot().teamName).toBeUndefined();
    room(FOUR);
    press("Space");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 2号");
    session.dispose();
  });

  it("ロビーに出す自動の名前は、番号を使わずに、開始したときに付く名前を返す", async () => {
    const storage = { getItem: vi.fn(() => "4"), setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    const session = await open(undefined, "");
    expect(session.displayTeamName()).toBe("町内会チーム 5号");
    expect(storage.setItem).not.toHaveBeenCalledWith(
      "funyaoji:auto-team-number",
      expect.anything(),
    );
    session.setTeamName("ふにゃ組");
    expect(session.displayTeamName()).toBe("ふにゃ組");
    session.setTeamName("");
    room(FOUR);
    press("Space");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 5号");
    expect(session.displayTeamName()).toBe("町内会チーム 5号");
    session.dispose();
  });

  it("デバッグ開始では、空の名前に番号を付けず、ランキングにも載せない", async () => {
    const storage = { getItem: vi.fn(() => "4"), setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    const session = await open(undefined, "");
    press("Enter");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(session.getSnapshot().teamName).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(vi.mocked(fetchRankings).mock.calls).toEqual(
      RANKING_PERIODS.map((period) => ["normal", "tilt", period]),
    );
    handlers.onMessage({ type: "ranking-rejected", timeMs: 4000, reason: "phones-missing" });
    expect(session.getSnapshot().ranking).toEqual({
      status: "ready",
      boards: boardsFor({ rankings: [] }),
    });
    expect(storage.setItem).not.toHaveBeenCalledWith(
      "funyaoji:auto-team-number",
      expect.anything(),
    );
    session.dispose();
  });

  it("空欄の名前は999号の次に1号に戻り、番号を保存する", async () => {
    const storage = {
      getItem: vi.fn(() => "999"),
      setItem: vi.fn(),
    };
    vi.stubGlobal("localStorage", storage);
    const session = await open(undefined, "");
    press("Space");
    expect(storage.setItem).not.toHaveBeenCalledWith(
      "funyaoji:auto-team-number",
      expect.anything(),
    );
    room(FOUR);
    press("Space");
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");
    expect(sent).toContainEqual({ type: "team-name", name: "町内会チーム 1号" });
    expect(storage.getItem).toHaveBeenCalledWith("funyaoji:auto-team-number");
    expect(
      storage.setItem.mock.calls.filter(([key]) => key === "funyaoji:auto-team-number"),
    ).toEqual([["funyaoji:auto-team-number", "1"]]);
    session.dispose();
  });

  it.each([
    [99, "町内会チーム 99号"],
    [100, "町内会チーム100号"],
    [999, "町内会チーム999号"],
  ])("番号 %i の自動チーム名は10文字に収まる", (number, name) => {
    expect(formatAutoTeamName(number)).toBe(name);
    expect(name).toHaveLength(10);
  });

  it("ゴールすると FINISH を出してから、止めたゲームを結果にして result を送る", async () => {
    const session = await open();
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    const result = { outcome: "goal", distanceM: 10, timeMs: 4000 } as const;
    game.onEnd(result);
    press("KeyR");
    press("Space");
    // FINISH の間につなぎ直しても、ロビーに戻さない
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    await vi.advanceTimersByTimeAsync(FINISH_MS - 1);
    expect(session.getSnapshot().flow.kind).toBe("finish");
    expect(resultSent()).toEqual([]);
    expect(stopOptions).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(session.getSnapshot().flow.kind).toBe("result");
    expect(resultSent()).toEqual([{ type: "phase", phase: "result", result }]);
    expect(stopOptions).toEqual([{ showResult: true }]);
    session.dispose();
  });

  it("正規化済みのチーム名をゴール後に読めて、やり直しでも引き継ぐ", async () => {
    const session = await open(undefined, "  ＡＢＣ  ");
    press("Enter");
    session.setTeamName("カウントダウン中の変更");
    await vi.advanceTimersByTimeAsync(3000);
    session.setTeamName("プレイ中の変更");
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(sent).toContainEqual({ type: "team-name", name: "ABC" });
    expect(resultSent()).toEqual([
      { type: "phase", phase: "result", result: { outcome: "goal", distanceM: 10, timeMs: 4000 } },
    ]);
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    expect(fetchRankings).not.toHaveBeenCalled();
    const entry = { rank: 2, teamName: "ABC", timeMs: 4000, createdAt: 2 };
    const rankings = [{ rank: 1, teamName: "先着", timeMs: 3500, createdAt: 1 }, entry];
    handlers.onMessage({
      type: "ranking-saved",
      timeMs: 4000,
      boards: boardsFor({ entry, rankings }),
    });
    expect(session.getSnapshot().ranking).toEqual({
      status: "ready",
      boards: boardsFor({ entry, rankings }),
    });
    session.setTeamName("結果での変更");
    expect(session.getSnapshot().teamName).toBe("ABC");
    press("KeyR");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(session.getSnapshot().teamName).toBe("ABC");
    expect(session.getSnapshot().teamNameInput).toBe("  ＡＢＣ  ");
    session.dispose();
  });

  it("ルームがランキングへの保存を断ると、ランキングの表示を失敗にする", async () => {
    const session = await open(undefined, "テスト");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    await goal(4000);
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    handlers.onMessage({ type: "ranking-rejected", timeMs: 4000, reason: "time-mismatch" });
    expect(session.getSnapshot().ranking).toEqual({ status: "failed" });
    expect(fetchRankings).not.toHaveBeenCalled();
    session.dispose();
  });

  it("10秒でランキングの表示を失敗にし、同じ結果の画面なら遅れて届いた順位を使う", async () => {
    const session = await open(undefined, "テスト");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    await goal(4000);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    await vi.advanceTimersByTimeAsync(1);
    expect(session.getSnapshot().ranking).toEqual({ status: "failed" });
    const entry = { rank: 1, teamName: "テスト", timeMs: 4000, createdAt: 1 };
    handlers.onMessage({
      type: "ranking-saved",
      timeMs: 4000,
      boards: boardsFor({ entry, rankings: [entry] }),
    });
    expect(session.getSnapshot().ranking).toEqual({
      status: "ready",
      boards: boardsFor({ entry, rankings: [entry] }),
    });
    session.dispose();
  });

  it("前のゴールへの返事が、もう一度のあとの結果に遅れて届いても使わない", async () => {
    const session = await open(undefined, "テスト");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    await goal(4000);
    press("KeyR");
    await vi.advanceTimersByTimeAsync(3000);
    await goal(5000);
    const old = { rank: 1, teamName: "テスト", timeMs: 4000, createdAt: 1 };
    handlers.onMessage({
      type: "ranking-saved",
      timeMs: 4000,
      boards: boardsFor({ entry: old, rankings: [old] }),
    });
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    const entry = { rank: 2, teamName: "テスト", timeMs: 5000, createdAt: 2 };
    handlers.onMessage({
      type: "ranking-saved",
      timeMs: 5000,
      boards: boardsFor({ entry, rankings: [old, entry] }),
    });
    expect(session.getSnapshot().ranking).toEqual({
      status: "ready",
      boards: boardsFor({ entry, rankings: [old, entry] }),
    });
    session.dispose();
  });

  it("結果の画面を離れてから届いたランキングの返事は捨てる", async () => {
    const session = await open(undefined, "テスト");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    await goal(4000);
    press("KeyR");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    const ranking = session.getSnapshot().ranking;
    handlers.onMessage({ type: "ranking-rejected", timeMs: 4000, reason: "error" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.getSnapshot().ranking).toBe(ranking);
    session.dispose();
  });

  it("転倒すると台詞を残し、モードと操作方法に対応するランキングを取得する", async () => {
    const session = await open();
    const rankings = [{ rank: 1, teamName: "テスト", timeMs: 4000, createdAt: 1 }];
    vi.mocked(fetchRankings).mockResolvedValue(rankings);
    session.setMode("hard");
    session.setInputMethod("camera");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "fell", distanceM: 1 }, "あいたたた…");
    expect(session.getSnapshot().speech).toBe("あいたたた…");
    expect(session.getSnapshot().ranking).toEqual({ status: "loading" });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(fetchRankings).mock.calls).toEqual(
      RANKING_PERIODS.map((period) => ["hard", "camera", period]),
    );
    expect(session.getSnapshot().ranking).toEqual({
      status: "ready",
      boards: boardsFor({ rankings }),
    });
    press("KeyR");
    expect(session.getSnapshot().speech).toBeUndefined();
    session.dispose();
  });

  it("取得できない期間が一つでもあれば、結果のランキングを失敗にする", async () => {
    vi.mocked(fetchRankings).mockImplementation(async (_mode, _input, period) => {
      if (period === "week") throw new Error("今週の記録を読めませんでした");
      return [];
    });
    const session = await open();
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "fell", distanceM: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchRankings).toHaveBeenCalledTimes(3);
    expect(session.getSnapshot().ranking).toEqual({ status: "failed" });
    session.dispose();
  });

  it("スマホからのチーム名はロビーで上書きでき、プレイ中と結果では無視する", async () => {
    const session = await open();
    handlers.onMessage({ type: "set-team-name", name: "最初の名前", joint: "rightHip" });
    expect(session.getSnapshot().teamName).toBe("最初の名前");
    handlers.onMessage({ type: "set-team-name", name: "次の名前", joint: "leftKnee" });
    expect(session.getSnapshot().teamName).toBe("次の名前");

    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    handlers.onMessage({ type: "set-team-name", name: "プレイ中", joint: "rightHip" });
    expect(session.getSnapshot().teamName).toBe("次の名前");

    game.onEnd({ outcome: "fell", distanceM: 1 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(session.getSnapshot().flow.kind).toBe("result");
    handlers.onMessage({ type: "set-team-name", name: "結果", joint: "rightHip" });
    expect(session.getSnapshot().teamName).toBe("次の名前");
    session.dispose();
  });

  it("スマホが自動の名前をそのまま決め直しても、全員が抜けたら次の番号にする", async () => {
    const session = await open(undefined, "");
    room(FOUR);
    handlers.onMessage({ type: "start", joint: "leftHip" });
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    handlers.onMessage({ type: "set-team-name", name: "町内会チーム 1号", joint: "rightHip" });
    expect(session.getSnapshot().teamNameInput).toBe("");
    for (const joint of FOUR) {
      const rest = session.getSnapshot().joints.filter((j) => j !== joint);
      handlers.onMessage({ type: "room", roomCode: "ABCD", joints: rest, vacated: joint });
    }
    expect(session.getSnapshot().teamName).toBeUndefined();
    session.dispose();
  });

  it("出場チームの欄を開いている間は、スマホからの名前で欄を上書きせず、閉じると打った名前で確定する", async () => {
    const session = await open(undefined, "前の名前");
    room(["rightHip", "leftHip"]);
    const teamNames = () => sent.filter((message) => message.type === "team-name");
    const before = teamNames().length;
    session.beginTeamNameEdit();
    expect(session.getSnapshot().teamNameEditing).toBe(true);
    session.setTeamName("ふにゃ");
    handlers.onMessage({ type: "set-team-name", name: "スマホの名前", joint: "rightHip" });
    expect(session.getSnapshot().teamNameInput).toBe("ふにゃ");
    expect(session.getSnapshot().teamName).toBe("ふにゃ");
    // 打っている途中の名前はスマホに送らない
    expect(teamNames()).toHaveLength(before);
    session.endTeamNameEdit("commit");
    expect(session.getSnapshot().teamNameEditing).toBe(false);
    expect(session.getSnapshot().teamName).toBe("ふにゃ");
    expect(teamNames().slice(before)).toEqual([{ type: "team-name", name: "ふにゃ" }]);
    session.dispose();
  });

  it("出場チームの欄を取りやめると、開いている間にスマホから届いた名前にし、届いていなければ開く前に戻す", async () => {
    const session = await open(undefined, "前の名前");
    room(["rightHip", "leftHip"]);
    session.beginTeamNameEdit();
    session.setTeamName("途中");
    session.endTeamNameEdit("cancel");
    expect(session.getSnapshot()).toMatchObject({
      teamNameInput: "前の名前",
      teamName: "前の名前",
      teamNameEditing: false,
    });

    session.beginTeamNameEdit();
    session.setTeamName("あ".repeat(11));
    handlers.onMessage({ type: "set-team-name", name: "スマホ1", joint: "rightHip" });
    handlers.onMessage({ type: "set-team-name", name: "スマホ2", joint: "leftHip" });
    expect(session.getSnapshot().teamNameInput).toBe("あ".repeat(11));
    session.endTeamNameEdit("cancel");
    expect(session.getSnapshot()).toMatchObject({
      teamNameInput: "スマホ2",
      teamNameError: undefined,
      teamName: "スマホ2",
    });
    expect(sent.filter((message) => message.type === "team-name").at(-1)).toEqual({
      type: "team-name",
      name: "スマホ2",
    });
    session.dispose();
  });

  it("出場チームの欄を開いて何も変えずに閉じたときは、開いている間にスマホから届いた名前にする", async () => {
    const session = await open(undefined, "前の名前");
    room(["rightHip"]);
    session.beginTeamNameEdit();
    handlers.onMessage({ type: "set-team-name", name: "スマホの名前", joint: "rightHip" });
    expect(session.getSnapshot().teamNameInput).toBe("前の名前");
    session.endTeamNameEdit("commit");
    expect(session.getSnapshot().teamName).toBe("スマホの名前");
    session.dispose();
  });

  it("出場チームの欄を開いたままスマホから開始すると、欄を閉じ、打った名前で始める", async () => {
    const session = await open(undefined, "");
    room(FOUR);
    session.beginTeamNameEdit();
    session.setTeamName("ふにゃ組");
    handlers.onMessage({ type: "set-team-name", name: "スマホの名前", joint: "rightHip" });
    handlers.onMessage({ type: "start", joint: "leftHip" });
    expect(session.getSnapshot().flow.kind).toBe("howto");
    expect(session.getSnapshot().teamNameEditing).toBe(false);
    expect(session.getSnapshot().teamName).toBe("ふにゃ組");
    expect(sent).toContainEqual({ type: "team-name", name: "ふにゃ組" });
    session.dispose();
  });

  it.each([
    ["スクリーン", (session: ScreenSession) => session.setTeamName("ふにゃ組")],
    [
      "スマホ",
      () => handlers.onMessage({ type: "set-team-name", name: "ふにゃ組", joint: "rightHip" }),
    ],
  ])(
    "%sで入れた名前は、1人の交代では残し、ロビーで全員が抜けたら外して名前なしを送る",
    async (_, name) => {
      const session = await open(undefined, "");
      room(FOUR);
      name(session);
      expect(session.getSnapshot().teamName).toBe("ふにゃ組");
      handlers.onMessage({ type: "start", joint: "leftHip" });
      handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      handlers.onMessage({
        type: "room",
        roomCode: "ABCD",
        joints: FOUR.slice(1),
        vacated: "rightHip",
      });
      room(FOUR);
      expect(session.getSnapshot().teamName).toBe("ふにゃ組");

      for (const joint of FOUR) {
        const rest = session.getSnapshot().joints.filter((j) => j !== joint);
        handlers.onMessage({ type: "room", roomCode: "ABCD", joints: rest, vacated: joint });
      }
      expect(session.getSnapshot()).toMatchObject({
        teamName: undefined,
        teamNameInput: "",
        teamNameError: undefined,
      });
      expect(sent.filter((message) => message.type === "team-name").at(-1)).toEqual({
        type: "team-name",
      });
      room(FOUR);
      handlers.onMessage({ type: "start", joint: "leftHip" });
      expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");
      session.dispose();
    },
  );

  it("出場チームの欄を開いたまま全員が抜けたら、欄を閉じて打っていた名前も外す", async () => {
    const session = await open(undefined, "");
    room(["rightHip"]);
    session.beginTeamNameEdit();
    session.setTeamName("ふにゃ組");
    handlers.onMessage({ type: "set-team-name", name: "スマホの名前", joint: "rightHip" });
    handlers.onMessage({ type: "room", roomCode: "ABCD", joints: [], vacated: "rightHip" });
    expect(session.getSnapshot()).toMatchObject({
      teamName: undefined,
      teamNameInput: "",
      teamNameEditing: false,
    });
    // 閉じたあとで取りやめても、前の名前やスマホの名前に戻さない
    session.endTeamNameEdit("cancel");
    expect(session.getSnapshot().teamName).toBeUndefined();
    session.dispose();
  });

  it("チーム名が変わったときに送り、再接続で現在の名前を送り直す", async () => {
    const session = await open(undefined, "");
    const teamNames = () => sent.filter((message) => message.type === "team-name");
    expect(teamNames()).toEqual([{ type: "team-name" }]);
    handlers.onMessage({ type: "set-team-name", name: "新しい名前", joint: "rightHip" });
    session.setTeamName(" 新しい名前 ");
    room(FOUR);
    const named = { type: "team-name", name: "新しい名前" };
    expect(teamNames()).toEqual([{ type: "team-name" }, named]);

    connectionOpen = false;
    handlers.onStateChange?.({ status: "reconnecting", attempt: 1 });
    connectionOpen = true;
    handlers.onStateChange?.({ status: "open" });
    expect(teamNames()).toEqual([{ type: "team-name" }, named, named]);

    connectionOpen = false;
    handlers.onStateChange?.({ status: "reconnecting", attempt: 1 });
    session.setTeamName("");
    expect(teamNames()).toEqual([{ type: "team-name" }, named, named]);
    connectionOpen = true;
    handlers.onStateChange?.({ status: "open" });
    expect(teamNames()).toEqual([{ type: "team-name" }, named, named, { type: "team-name" }]);
    session.dispose();
  });

  it("チーム名は変換中の文字を保ち、共通スキーマで入力直後に検証する", async () => {
    const session = await open();
    session.setTeamName("  ＡＢＣ  ");
    expect(session.getSnapshot().teamNameInput).toBe("  ＡＢＣ  ");
    expect(session.getSnapshot().teamNameError).toBeUndefined();
    expect(session.getSnapshot().teamName).toBe("ABC");
    session.setTeamName("あ".repeat(11));
    expect(session.getSnapshot().teamNameError).toBe("チーム名は10文字までです");
    expect(session.getSnapshot().teamName).toBeUndefined();
    session.setTeamName("家族👨‍👩‍👧‍👦");
    expect(session.getSnapshot().teamNameError).toBeUndefined();
    session.setTeamName("\u200b");
    expect(session.getSnapshot().teamNameError).toBeDefined();
    session.setTeamName("名前\n改行");
    expect(session.getSnapshot().teamNameError).toBeDefined();
    session.dispose();
  });

  it("チーム名の入力欄で Space・R を押しても開始しない", async () => {
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    const target = Object.assign(new HTMLElement(), {
      id: "team-name",
      tagName: "INPUT",
      closest: (selector: string) => (selector.includes("input") ? target : null),
    });
    const preventDefault = vi.fn();
    for (const code of ["Space", "KeyR"]) {
      fire("keydown", code, { target, preventDefault });
    }
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(preventDefault).not.toHaveBeenCalled();
    session.dispose();
  });

  it.each([true, false])(
    "「出場チーム」の入力欄の Enter では開始しない（debug=%s）",
    async (debugEnabled) => {
      const session = await open(undefined, "テスト", debugEnabled);
      const target = Object.assign(new HTMLElement(), {
        id: "team-name",
        tagName: "INPUT",
        closest: (selector: string) => (selector.includes("input") ? target : null),
      });
      const preventDefault = vi.fn();
      fire("keydown", "Enter", { target, preventDefault });
      expect(session.getSnapshot().flow.kind).toBe("lobby");
      expect(preventDefault).not.toHaveBeenCalled();
      session.dispose();
    },
  );

  it("デバッグなしでは Enter・R・Q/W/O/P は効かず、Space と M は効く", async () => {
    const session = await open(undefined, "テスト", false);
    room(FOUR);
    press("Enter");
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(listeners.keyup).toBeUndefined();
    press("KeyM");
    expect(session.getSnapshot().audio.muted).toBe(true);
    press("Space");
    expect(session.getSnapshot().flow.kind).toBe("howto");
    press("Space");
    await vi.advanceTimersByTimeAsync(3000);
    press("KeyR");
    expect(session.getSnapshot().flow.kind).toBe("playing");
    const before = { ...inputs() };
    for (const code of ["KeyQ", "KeyW", "KeyO", "KeyP"]) fire("keydown", code);
    frames(5);
    expect(inputs()).toEqual(before);
    // 空きがあるときも、観客の画面にキーの案内を出さない
    const seats = seatsOf({
      ...session.getSnapshot(),
      joints: [],
      flow: { kind: "playing", players: [] },
    });
    for (const seat of Object.values(seats)) expect(seat.key).toBeUndefined();
    press("Space");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    session.dispose();
  });

  it("ロビーの練習は選んでいるモードで吊り、モードを切り替えると作り直す", async () => {
    const session = await open();
    expect(practiceModes).toEqual(["normal"]);
    session.setMode("hard");
    expect(practiceModes).toEqual(["normal", "hard"]);
    // 同じモードを選び直しても作り直さない
    session.setMode("hard");
    expect(practiceModes).toEqual(["normal", "hard"]);
    // 結果からロビーに戻るときも、選んでいるモードで吊る
    room(["rightHip", "leftKnee"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "fell", distanceM: 1 });
    room(["rightHip"]);
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(practiceModes).toEqual(["normal", "hard", "hard"]);
    // ルームを作り直しても、選んでいるモードで吊る
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    connections[1]!.handlers.onMessage({ type: "room", roomCode: "WXYZ", joints: [] });
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.handlers.onMessage({ type: "room-closed" });
    await pending;
    expect(session.getSnapshot().mode).toBe("hard");
    expect(practiceModes).toEqual(["normal", "hard", "hard", "hard"]);
    session.setMode("normal");
    expect(practiceModes).toEqual(["normal", "hard", "hard", "hard", "normal"]);
    session.dispose();
  });

  it("遊び方でルームを作り直すと、残り時間、席の予約、自動で付けた名前を消す", async () => {
    const session = await open(undefined, "");
    room(FOUR);
    session.start();
    room(FOUR.filter((joint) => joint !== "leftKnee"));
    expect(session.getSnapshot().reserved).toEqual({ leftKnee: 10 });
    expect(session.getSnapshot().howtoRemainingSec).toBe(30);
    expect(session.getSnapshot().teamName).toBe("町内会チーム 1号");
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    connections[1]!.handlers.onMessage({ type: "room", roomCode: "WXYZ", joints: [] });
    await vi.advanceTimersByTimeAsync(0);
    connections[0]!.handlers.onMessage({ type: "room-closed" });
    await pending;
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().howtoRemainingSec).toBeUndefined();
    expect(session.getSnapshot().reserved).toEqual({});
    expect(session.getSnapshot().teamName).toBeUndefined();
    expect(setSeats.mock.lastCall?.[0].leftKnee.state).toEqual({ kind: "empty" });
    session.dispose();
  });

  it("新ルームの接続と旧ルームの終了を確認するまで切り替えず、古い通知を捨てる", async () => {
    const session = await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    const old = connections[0]!;
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    expect(old.closed).toBe(false);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    expect(old.sent).not.toContainEqual({ type: "close-room" });
    const next = connections[1]!;
    next.handlers.onMessage({ type: "room", roomCode: "WXYZ", joints: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(old.sent).toContainEqual({ type: "close-room" });
    expect(session.getSnapshot().room).toMatchObject({ roomCode: "ABCD" });
    old.handlers.onMessage({ type: "room-closed" });
    await pending;
    expect(old.closed).toBe(true);
    // 入れた名前も外し、新しいルームのスマホには名前なしを送る
    expect(next.sent.filter((message) => message.type === "team-name")).toEqual([
      { type: "team-name" },
    ]);
    expect(calls).toEqual(["practice", "reset", "stop", "practice"]);
    // ルームを閉じて止めるときは、結果の画面にしない
    expect(stopOptions).toEqual([undefined]);
    expect(session.getSnapshot()).toMatchObject({
      room: { roomCode: "WXYZ" },
      flow: { kind: "lobby" },
      joints: [],
      active: [],
      recreation: { status: "idle" },
      teamName: undefined,
      teamNameInput: "",
    });
    old.handlers.onMessage({ type: "room", roomCode: "ABCD", joints: ["leftHip"] });
    old.handlers.onStateChange?.({ status: "reconnecting", attempt: 1 });
    old.handlers.onMessage({ type: "tilt", joint: "leftHip", seq: 1, angle: 90 });
    expect(session.getSnapshot()).toMatchObject({
      room: { roomCode: "WXYZ", connection: { status: "open" } },
      joints: [],
    });
    expect(session.debug.tilts).toEqual({});
    session.dispose();
  });

  it("429 で新ルームを作れなければ、前のプレイと参加者を維持する", async () => {
    const session = await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    vi.mocked(createRoom).mockRejectedValueOnce(new Error("今日はもう作れません"));
    await session.recreateRoom();
    expect(session.getSnapshot()).toMatchObject({
      room: { roomCode: "ABCD" },
      flow: { kind: "playing" },
      joints: ["rightHip"],
      recreation: { status: "failed", message: "今日はもう作れません" },
    });
    expect(connections).toHaveLength(1);
    expect(connections[0]!.closed).toBe(false);
    expect(sent).not.toContainEqual({ type: "close-room" });
    session.dispose();
  });

  it("新ルームにつながらなければ旧ルームを閉じず、作成の連打も受け付けない", async () => {
    const session = await open();
    const old = connections[0]!;
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    connections[1]!.handlers.onMessage({ type: "rejected", reason: "no-room" });
    await pending;
    expect(createRoom).toHaveBeenCalledTimes(2);
    expect(old.closed).toBe(false);
    expect(old.sent).not.toContainEqual({ type: "close-room" });
    expect(session.getSnapshot().recreation.status).toBe("failed");
    session.dispose();
  });

  it("旧ルーム終了の返事が無いときは新ルームを破棄し、エラーを出す", async () => {
    const session = await open();
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    connections[1]!.handlers.onMessage({ type: "room", roomCode: "WXYZ", joints: [] });
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(connections[1]!.sent).toContainEqual({ type: "close-room" });
    expect(connections[1]!.closed).toBe(true);
    expect(session.getSnapshot()).toMatchObject({
      room: { roomCode: "ABCD" },
      recreation: { status: "failed" },
    });
    // タイムアウト後に終了の返事が遅れても、閉じたルームでゲームを続けない。
    connections[0]!.handlers.onMessage({ type: "room-closed" });
    connections[0]!.handlers.onStateChange?.({
      status: "closed",
      code: 4003,
      reason: "room-closed",
    });
    expect(calls.filter((c) => c === "stop")).toHaveLength(1);
    expect(session.getSnapshot().room).toMatchObject({ connection: { status: "closed" } });
    session.dispose();
  });

  it("作成中に画面を閉じたら、遅い結果で新ルームへ切り替えない", async () => {
    const session = await open();
    vi.mocked(createRoom).mockResolvedValueOnce({ roomCode: "WXYZ", screenToken: "token-WXYZ" });
    const pending = session.recreateRoom();
    await vi.advanceTimersByTimeAsync(0);
    session.dispose();
    await pending;
    expect(connections.every((c) => c.closed)).toBe(true);
    expect(session.getSnapshot().room).toMatchObject({ roomCode: "ABCD" });
  });

  it("4人そろっていても、ボタンのSpaceとメニュー・確認画面のキーは開始ややり直しに使わない", async () => {
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    const button = Object.assign(new HTMLElement(), {
      tagName: "BUTTON",
      closest: (selector: string): HTMLElement | null => (selector === "button" ? button : null),
    });
    fire("keydown", "Space", { target: button });
    fire("keyup", "Space", { target: button });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    const menu = Object.assign(new HTMLElement(), {
      tagName: "BUTTON",
      closest: (selector: string): HTMLElement | null =>
        selector.includes("[role=dialog]") ? menu : null,
    });
    fire("keydown", "Enter", { target: menu });
    fire("keyup", "Enter", { target: menu });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    press("Space");
    press("Space");
    await vi.advanceTimersByTimeAsync(3000);
    const dialog = Object.assign(new HTMLElement(), {
      tagName: "BUTTON",
      closest: (selector: string): HTMLElement | null =>
        selector.includes("dialog") ? dialog : null,
    });
    fire("keydown", "KeyR", { target: dialog });
    fire("keyup", "KeyR", { target: dialog });
    expect(session.getSnapshot().flow.kind).toBe("playing");
    session.dispose();
  });

  it("M キーで全音を切り替え、キーの長押しでは切り替えを繰り返さない", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    press("KeyM");
    expect(session.getSnapshot().audio.muted).toBe(true);
    fire("keydown", "KeyM", { repeat: true });
    expect(audio.setMuted.mock.calls).toEqual([[true]]);
    press("KeyM");
    expect(audio.setMuted.mock.calls).toEqual([[true], [false]]);
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    session.dispose();
  });

  it("「はじめる」の前に音量を変えられ、正の音量にするとミュートを解除する", () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = new ScreenSession({} as HTMLElement, false, audio);
    expect(session.getSnapshot().audio.volume).toBe(DEFAULT_VOLUME);
    session.toggleMute();
    audio.unlock.mockClear();
    session.setVolume(-0.5);
    expect(audio.unlock).toHaveBeenCalledBefore(audio.setVolume);
    expect(audio.setVolume).toHaveBeenLastCalledWith(0);
    expect(audio.setMuted.mock.calls).toEqual([[true]]);
    expect(session.getSnapshot().audio).toMatchObject({ muted: true, volume: 0 });
    session.setVolume(1.5);
    expect(audio.setVolume).toHaveBeenLastCalledWith(1);
    expect(audio.setMuted.mock.calls).toEqual([[true], [false]]);
    session.setVolume(0.3);
    session.setInputMethod("camera");
    session.begin();
    expect(session.getSnapshot()).toMatchObject({
      started: true,
      input: "camera",
      audio: { muted: false, volume: 0.3 },
    });
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("試聴では音を有効にして参加音を鳴らす", () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = new ScreenSession({} as HTMLElement, false, audio);
    session.previewVolume();
    expect(audio.unlock).toHaveBeenCalledOnce();
    expect(audio.unlock).toHaveBeenCalledBefore(audio.play);
    expect(audio.play.mock.calls).toEqual([["join"]]);
  });

  it("参加状態の再通知で参加音を重複させず、戻った関節では鳴らす", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    room(["rightHip"]);
    room(["rightHip"]);
    room(["rightHip", "leftHip"]);
    room(["leftHip"]);
    room(["rightHip", "leftHip"]);
    expect(audio.play.mock.calls).toEqual([["join"], ["join"], ["join"]]);
    session.dispose();
    expect(audio.dispose).toHaveBeenCalledOnce();
  });

  it("キーで音を有効にし、カウントダウン・開始・終了と BGM を進行に合わせる", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    press("Enter");
    expect(audio.unlock).toHaveBeenCalledOnce();
    expect(audio.play.mock.calls).toEqual([["countdown"]]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(audio.play.mock.calls).toEqual([
      ["countdown"],
      ["countdown"],
      ["countdownLast"],
      ["start"],
    ]);
    expect(audio.setPlaying).toHaveBeenLastCalledWith(true);
    press("KeyR");
    expect(audio.setPlaying).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(audio.play.mock.calls.slice(-2)).toEqual([["countdownLast"], ["start"]]);
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    expect(audio.play).toHaveBeenLastCalledWith("goal");
    expect(audio.setPlaying).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    press("KeyR");
    await vi.advanceTimersByTimeAsync(1500);
    game.onImpact?.("sat");
    expect(audio.play).toHaveBeenLastCalledWith("sat");
    expect(audio.setPlaying).toHaveBeenLastCalledWith(true);
    const sounds = audio.play.mock.calls.length;
    game.onEnd({ outcome: "sat", distanceM: 1 });
    expect(audio.play).toHaveBeenCalledTimes(sounds);
    expect(audio.setPlaying).toHaveBeenLastCalledWith(false);
    session.dispose();
  });

  it.each([
    { outcome: "sat", effect: "sat" },
    { outcome: "fell", effect: "fell" },
  ] as const)(
    "$outcome で終わった瞬間に $effect を鳴らし、結果に移っても重ねない",
    async ({ outcome, effect }) => {
      const audio = {
        unlock: vi.fn(),
        play: vi.fn(),
        setPlaying: vi.fn(),
        setMuted: vi.fn(),
        setVolume: vi.fn(),
        dispose: vi.fn(),
      };
      const session = await open(audio);
      press("Enter");
      await vi.advanceTimersByTimeAsync(3000);
      game.onImpact?.(outcome);
      expect(audio.play).toHaveBeenLastCalledWith(effect);
      const sounds = audio.play.mock.calls.length;
      game.onEnd({ outcome, distanceM: 1 });
      expect(audio.play).toHaveBeenCalledTimes(sounds);
      session.dispose();
    },
  );

  it("駅ではゴール音を差し替え、転倒と座り込みの音に発車ベルを重ねる", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    session.setMode("station");
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "goal", distanceM: 10, timeMs: 4000 });
    expect(audio.play).toHaveBeenLastCalledWith("stationGoal");
    expect(audio.play).not.toHaveBeenCalledWith("goal");
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    for (const outcome of ["fell", "sat"] as const) {
      press("KeyR");
      await vi.advanceTimersByTimeAsync(1500);
      game.onImpact?.(outcome);
      expect(audio.play).toHaveBeenLastCalledWith(outcome);
      // 発車ベルは、電車が出る 0.8 秒後に鳴らす
      await vi.advanceTimersByTimeAsync(STATION_DEPARTURE_DELAY_MS);
      expect(audio.play).toHaveBeenLastCalledWith("stationDeparture");
      const sounds = audio.play.mock.calls.length;
      game.onEnd({ outcome, distanceM: 1 });
      expect(audio.play).toHaveBeenCalledTimes(sounds);
    }
    // 電車が出る前にやり直したら、発車ベルは鳴らさない
    press("KeyR");
    await vi.advanceTimersByTimeAsync(1500);
    game.onImpact?.("fell");
    press("KeyR");
    const departures = audio.play.mock.calls.filter(([e]) => e === "stationDeparture").length;
    await vi.advanceTimersByTimeAsync(STATION_DEPARTURE_DELAY_MS * 2);
    expect(audio.play.mock.calls.filter(([e]) => e === "stationDeparture")).toHaveLength(
      departures,
    );
    session.dispose();
  });

  it("ロビーのクリックでも音を有効にでき、切断の結果で BGM を止める", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    fire("click");
    expect(audio.unlock).toHaveBeenCalledOnce();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    audio.play.mockClear();
    room([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(audio.play).toHaveBeenCalledExactlyOnceWith("disconnected");
    expect(audio.setPlaying).toHaveBeenLastCalledWith(false);
    session.dispose();
  });

  it("終わったときに切れていたら、つなぎ直したときに結果を送り直し、結果の画面を残す", async () => {
    const session = await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    press("Space");
    press("Space");
    await vi.advanceTimersByTimeAsync(3000);
    connectionOpen = false;
    game.onEnd({ outcome: "fell", distanceM: 1 });
    connectionOpen = true;
    // つなぎ直すと、サーバーは持っている phase（playing のまま）を送ってくる
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });

    expect(session.getSnapshot().flow.kind).toBe("result");
    expect(sent).toContainEqual({
      type: "phase",
      phase: "result",
      result: { outcome: "fell", distanceM: 1 },
    });
  });

  it("phase を送ったら、続けて status を送る", async () => {
    await open();
    room(["rightHip", "leftHip", "rightKnee", "leftKnee"]);
    await vi.advanceTimersByTimeAsync(2000);
    press("Space");
    sent.length = 0;
    press("Space");

    expect(sent.map((m) => m.type)).toEqual(["phase", "status"]);
  });

  it("キーボードで動かしている関節の入力を、room が届いても戻さない", async () => {
    await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    inputs().leftHip = 0.9;
    room(["rightHip"]);

    expect(inputs().leftHip).toBe(0.9);
  });

  it("キーボードが動かすのは、カウントダウンとプレイ中の、スマホのいない関節だけ", async () => {
    const session = await open();
    room(["rightHip"]);
    expect(keyboardControls("leftHip")).toBe(false); // ロビー
    press("Enter");
    expect(keyboardControls("leftHip")).toBe(true); // カウントダウン
    await vi.advanceTimersByTimeAsync(3000);
    expect(keyboardControls("rightHip")).toBe(false);
    expect(keyboardControls("leftHip")).toBe(true);
    // つまみでつかんでいる関節と、お手本の間は、そちらに任せる
    session.grab("leftHip", true);
    expect(keyboardControls("leftHip")).toBe(false);
    session.grab("leftHip", false);
    expect(keyboardControls("leftHip")).toBe(true);
    session.setAutoplay(true);
    expect(keyboardControls("leftHip")).toBe(false);
    session.setAutoplay(false);
    game.onEnd({ outcome: "fell", distanceM: 1 });
    expect(keyboardControls("leftHip")).toBe(false); // 結果
  });

  it("やり直したあと、前の走りで離したキーの関節を、キーボードが動かさない", async () => {
    const { NEUTRAL_INPUTS } = await import("../game/body.ts");
    const { RELEASED_INPUT } = await import("../game/keyboard.ts");
    await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    fire("keydown", "KeyW");
    frames(2);
    fire("keyup", "KeyW");
    frames(1);
    // 離したときの値へ戻っている途中
    expect(inputs().leftHip).toBeGreaterThan(RELEASED_INPUT.hip);
    press("KeyR");
    frames(10);

    expect(inputs().leftHip).toBe(NEUTRAL_INPUTS.leftHip);
  });

  it("結果の画面のあとに入ったスマホの関節は、やり直してもキーボードが動かさない", async () => {
    await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    game.onEnd({ outcome: "fell", distanceM: 1 });
    room(["rightHip", "leftHip"]);
    press("KeyR");
    handlers.onMessage({ type: "tilt", joint: "leftHip", seq: 1, angle: 45 });
    fire("keydown", "KeyW");
    frames(5);

    expect(keyboardControls("leftHip")).toBe(false);
    expect(inputs().leftHip).toBe(0.5);
  });

  it("キーで戻している途中に、つまみを短くつかんで離しても、つまみの値を戻さない", async () => {
    const session = await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    fire("keydown", "KeyW");
    frames(2);
    fire("keyup", "KeyW");
    frames(1);
    // フレームの間に、つかんで離す
    session.grab("leftHip", true);
    session.setInput("leftHip", 0.9);
    session.grab("leftHip", false);
    frames(10);

    expect(inputs().leftHip).toBe(0.9);
  });

  it("つまみをつかんだままロビーに戻っても、次のプレイではキーボードが効く", async () => {
    const session = await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    session.grab("leftHip", true);
    // つなぎ直すと、サーバーが持つ playing が届き、ロビーに戻る。つまみは消え、離したことは届かない
    handlers.onMessage({ type: "phase", phase: "playing", mode: "normal", input: "tilt" });
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    press("Enter");

    expect(keyboardControls("leftHip")).toBe(true);
  });

  it("やり直すと、前の走りのキーボードの入力を持ち越さない", async () => {
    const { NEUTRAL_INPUTS } = await import("../game/body.ts");
    await open();
    room(["rightHip"]);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    inputs().leftKnee = 1;
    game.onEnd({ outcome: "fell", distanceM: 1 });
    press("Space");

    expect(inputs().leftKnee).toBe(NEUTRAL_INPUTS.leftKnee);
  });

  describe("プレイ中に切れたスマホ", () => {
    async function startPlaying() {
      const session = await open();
      room(FOUR);
      press("Space");
      press("Space");
      await vi.advanceTimersByTimeAsync(3000);
      expect(session.getSnapshot().flow.kind).toBe("playing");
      return session;
    }

    it("ロビーに戻さず、その関節の入力を 0 にして、届く古い tilt は無視する", async () => {
      const session = await startPlaying();
      handlers.onMessage({ type: "tilt", joint: "leftKnee", seq: 1, angle: 80 });
      expect(inputs().leftKnee).toBeCloseTo(80 / 90);
      room(FOUR.filter((j) => j !== "leftKnee"));
      handlers.onMessage({ type: "tilt", joint: "leftKnee", seq: 2, angle: 80 });

      expect(session.getSnapshot().flow.kind).toBe("playing");
      expect(inputs().leftKnee).toBe(0);
      expect(session.getSnapshot().absent).toEqual({ leftKnee: 10 });
    });

    it("10秒のうちに戻れば、プレイを続け、tilt が効く", async () => {
      const session = await startPlaying();
      room(FOUR.filter((j) => j !== "leftKnee"));
      await vi.advanceTimersByTimeAsync(9_000);
      room(FOUR);
      await vi.advanceTimersByTimeAsync(5_000);
      handlers.onMessage({ type: "tilt", joint: "leftKnee", seq: 3, angle: 45 });

      expect(session.getSnapshot().flow.kind).toBe("playing");
      expect(session.getSnapshot().absent).toEqual({});
      expect(inputs().leftKnee).toBe(0.5);
      expect(calls).not.toContain("stop");
    });

    it("10秒たっても戻らなければ、ゲームを止め、距離だけの切断の結果を出す", async () => {
      stopDistance = 4.5;
      const session = await startPlaying();
      room(FOUR.filter((j) => j !== "leftKnee"));
      await vi.advanceTimersByTimeAsync(9_000);
      expect(session.getSnapshot().flow.kind).toBe("playing");
      // 残り秒数は 100ms ごとに数え直すので、1秒ぶん以内のずれは許す
      expect(session.getSnapshot().absent.leftKnee).toBeLessThanOrEqual(2);
      sent.length = 0;
      await vi.advanceTimersByTimeAsync(1_000);

      expect(calls).toContain("stop");
      expect(stopOptions).toEqual([{ showResult: true }]);
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "result",
        result: { outcome: "disconnected", distanceM: 4.5 },
      });
      expect(sent).toContainEqual({
        type: "phase",
        phase: "result",
        result: { outcome: "disconnected", distanceM: 4.5 },
      });
      expect(session.getSnapshot().absent).toEqual({});
    });

    it("待つあいだにゴール・転倒で終わったら、待ちは消え、切断の結果にならない", async () => {
      const session = await startPlaying();
      room(FOUR.filter((j) => j !== "leftKnee"));
      game.onEnd({ outcome: "fell", distanceM: 2 });
      await vi.advanceTimersByTimeAsync(61_000);

      expect(session.getSnapshot().flow).toMatchObject({
        kind: "result",
        result: { outcome: "fell" },
      });
    });

    it("プレイ中にやり直すと、同じ4人でカウントダウンになり、待ちは数え直す", async () => {
      const session = await startPlaying();
      room(FOUR.filter((j) => j !== "leftKnee"));
      await vi.advanceTimersByTimeAsync(5_000);
      calls.length = 0;
      press("KeyR");

      expect(session.getSnapshot().flow).toEqual({
        kind: "countdown",
        countdownKind: "readyGo",
        step: { label: "よーい" },
        players: FOUR,
      });
      expect(calls).toEqual(["reset"]);
      expect(session.getSnapshot().absent).toEqual({ leftKnee: 10 });
      await vi.advanceTimersByTimeAsync(1_500 + 3_000);
      expect(session.getSnapshot().flow.kind).toBe("playing");
    });

    it("カウントダウン中のやり直しでは、元のタイマーを止めて「よーい」から始める", async () => {
      const session = await open();
      room(FOUR);
      press("Space");
      press("Space");
      await vi.advanceTimersByTimeAsync(2_000);
      expect(session.getSnapshot().flow).toMatchObject({ kind: "countdown", step: { label: "1" } });
      press("Space");
      await vi.advanceTimersByTimeAsync(1_499);
      expect(session.getSnapshot().flow).toMatchObject({
        kind: "countdown",
        step: { label: "よーい" },
      });
      await vi.advanceTimersByTimeAsync(1);
      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "playing" },
        startLabel: "ドン！",
      });
    });
  });

  it("開始とやり直しのたびに、その時点の関節ごとの片道の遅延を送る", async () => {
    const session = await open();
    handlers.onLatency({
      rightHip: { median: 42.4, latest: 50, missed: 0 },
      leftKnee: { median: null, latest: 129.7, missed: 0 },
      leftHip: { median: null, latest: null, missed: 1 },
    });
    session.startDebug();
    handlers.onLatency({});
    session.restart();
    expect(sent.filter((message) => message.type === "phase")).toEqual([
      {
        type: "phase",
        phase: "playing",
        mode: "normal",
        input: "tilt",
        balls: true,
        countdown: {
          kind: "count",
          durationMs: 3_000,
          // いちばん遅い leftKnee の 130ms だけ、最初の表示を待つ
          remainingMs: 3_130,
          delayMs: { rightHip: 42, leftKnee: 130 },
        },
      },
      {
        type: "phase",
        phase: "playing",
        mode: "normal",
        input: "tilt",
        balls: true,
        countdown: { kind: "readyGo", durationMs: 1_500, remainingMs: 1_500, delayMs: {} },
      },
    ]);
  });

  it("いちばん遅いスマホの遅延のぶん、最初の数字と音を待つ", async () => {
    const audio = {
      unlock: vi.fn(),
      play: vi.fn(),
      setPlaying: vi.fn(),
      setMuted: vi.fn(),
      setVolume: vi.fn(),
      dispose: vi.fn(),
    };
    const session = await open(audio);
    handlers.onLatency({ rightHip: { median: 200, latest: 200, missed: 0 } });
    session.startDebug();
    expect(session.getSnapshot().flow).toMatchObject({ kind: "countdown", step: { label: "" } });
    expect(audio.play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(199);
    expect(session.getSnapshot().flow).toMatchObject({ step: { label: "" } });
    await vi.advanceTimersByTimeAsync(1);
    expect(session.getSnapshot().flow).toMatchObject({ step: { label: "3" } });
    expect(audio.play.mock.calls).toEqual([["countdown"]]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
  });

  it("カウントダウン中にスマホが1台切れても、数え続けて GO! を出す", async () => {
    const session = await open();
    room(FOUR);
    session.start();
    press("Space");
    await vi.advanceTimersByTimeAsync(1_000);
    room(FOUR.filter((joint) => joint !== "leftKnee"));
    expect(session.getSnapshot().flow).toMatchObject({
      kind: "countdown",
      step: { label: "2" },
      players: FOUR,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "playing", players: FOUR },
      startLabel: "GO!",
      absent: { leftKnee: 8 },
    });
    await vi.advanceTimersByTimeAsync(GO_DISPLAY_MS - 1);
    expect(session.getSnapshot().startLabel).toBe("GO!");
    await vi.advanceTimersByTimeAsync(1);
    expect(session.getSnapshot().startLabel).toBeUndefined();
  });

  it("タイマーが遅れても、次の数字と開始は最初の時刻から数える", async () => {
    const session = await open();
    session.startDebug();
    const now = performance.now.bind(performance);
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 250);
    try {
      await vi.advanceTimersByTimeAsync(1_000);
      expect(session.getSnapshot().flow).toMatchObject({ step: { label: "2" } });
      await vi.advanceTimersByTimeAsync(750);
      expect(session.getSnapshot().flow).toMatchObject({ step: { label: "1" } });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(session.getSnapshot().flow.kind).toBe("playing");
    } finally {
      clock.mockRestore();
    }
  });
});

describe("「はじめる」の前", () => {
  it("4人そろっていても、スマホとキーからの開始を受け付けない", async () => {
    const session = new ScreenSession({} as HTMLElement, false);
    session.setTeamName("テスト");
    session.open();
    await vi.advanceTimersByTimeAsync(10);
    handlers.onStateChange?.({ status: "open" });
    room(FOUR);

    handlers.onMessage({ type: "start", joint: "leftHip" });
    press("Space");
    press("Enter");
    expect(session.getSnapshot().flow.kind).toBe("lobby");

    session.begin();
    press("Space");
    expect(session.getSnapshot().flow.kind).not.toBe("lobby");
    session.dispose();
  });
});

describe("野次のスタンプ", () => {
  it("プレイ中だけ出し、3秒で消す。多すぎたら古いものから消し、プレイが終わったら全部消す", async () => {
    const session = await open();
    handlers.onMessage({ type: "heckle", stamp: "cheer" });
    expect(session.getSnapshot().heckles).toEqual([]);

    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    handlers.onMessage({ type: "heckle", stamp: "fall" });
    const [first] = session.getSnapshot().heckles;
    expect(first).toMatchObject({ stamp: "fall" });
    expect(first!.x).toBeGreaterThanOrEqual(0.2);
    expect(first!.x).toBeLessThanOrEqual(0.8);
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.getSnapshot().heckles).toEqual([]);

    for (let i = 0; i < 14; i++) handlers.onMessage({ type: "heckle", stamp: "go" });
    const shown = session.getSnapshot().heckles;
    expect(shown).toHaveLength(12);
    expect(shown[0]!.id).toBeGreaterThan(first!.id + 2);

    game.onEnd({ outcome: "fell", distanceM: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().flow.kind).not.toBe("playing");
    expect(session.getSnapshot().heckles).toEqual([]);
    session.dispose();
  });
});

describe("野次の玉", () => {
  it("玉ありのプレイ中だけ投げる。玉なしにできるのはロビーだけで、プレイの phase で知らせる", async () => {
    const session = await open();
    handlers.onMessage({ type: "throw" });
    expect(throwBall).not.toHaveBeenCalled();

    press("Enter");
    // カウントダウンのあいだは投げない
    handlers.onMessage({ type: "throw" });
    expect(throwBall).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    handlers.onMessage({ type: "throw" });
    expect(throwBall).toHaveBeenCalledTimes(1);

    // プレイ中は変えられない
    session.setBalls(false);
    expect(session.getSnapshot().balls).toBe(true);
    session.dispose();
  });

  it("玉なしにすると、プレイ中でも投げず、phase で玉なしを知らせる", async () => {
    const session = await open();
    session.setBalls(false);
    expect(session.getSnapshot().balls).toBe(false);
    press("Enter");
    await vi.advanceTimersByTimeAsync(3000);
    handlers.onMessage({ type: "throw" });
    expect(throwBall).not.toHaveBeenCalled();
    expect(sent.find((m) => m.type === "phase" && m.phase === "playing")).toMatchObject({
      balls: false,
    });
    session.dispose();
  });
});

describe("soloViewOptions", () => {
  it("縦向きの間だけ、縦向きの切り取り方を渡し、Canvas の HUD を隠す", () => {
    let portrait = true;
    const options = soloViewOptions(
      () => portrait,
      () => portrait,
    );
    expect(options.hideHud?.()).toBe(true);
    expect(options.framing?.()).toBe(SOLO_PORTRAIT_FRAMING);
    portrait = false;
    expect(options.hideHud?.()).toBe(false);
    expect(options.framing?.()).toBeUndefined();
  });

  it("幅の狭い横向きでは、切り取り方は横向きのまま、Canvas の HUD だけを隠す", () => {
    const options = soloViewOptions(
      () => false,
      () => true,
    );
    expect(options.hideHud?.()).toBe(true);
    expect(options.framing?.()).toBeUndefined();
  });
});

describe("ひとりで遊ぶ", () => {
  const bestKey = "funyaoji:solo-best:normal";
  async function openSolo(started = true) {
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      demoRecords: theoryRecord,
    });
    session.open();
    if (started) session.begin();
    await vi.advanceTimersByTimeAsync(0);
    return session;
  }

  it("ひとり用も、期間キーでロビーと結果のランキングを切り替える", async () => {
    const session = await openSolo();
    press("Numpad2");
    expect(session.getSnapshot().rankingPeriod).toBe("week");
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(8_000);
    press("Numpad3");
    expect(session.getSnapshot()).toMatchObject({ flow: { kind: "result" }, rankingPeriod: "all" });
    session.dispose();
  });

  it("通信せず、練習・カウントダウン・プレイでキーを使い、プレイ中は画面のボタンも使える", async () => {
    const session = await openSolo();
    expect(session.getSnapshot()).toMatchObject({
      solo: true,
      room: { status: "solo" },
      game: "ready",
    });
    expect(document.documentElement.dataset).toHaveProperty("solo");
    expect(listeners.pagehide).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(JOINTS.every(keyboardControls)).toBe(true);
    fire("keydown", "KeyQ");
    frames(2);
    expect(session.readInput("rightHip")).toBe(0.8);
    fire("keyup", "KeyQ");
    expect(seatsOf(session.getSnapshot()).rightHip).toMatchObject({ showName: true, key: "Q" });
    press("KeyD");
    expect(session.getSnapshot().opsOpen).toBe(false);

    press("Enter");
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "countdown", players: [] },
      teamName: undefined,
    });
    expect(JOINTS.every(keyboardControls)).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    expect(JOINTS.every(keyboardControls)).toBe(true);
    session.pressKey("leftKnee", true);
    expect(session.isKeyHeld("leftKnee")).toBe(true);
    frames(2);
    expect(session.readInput("leftKnee")).toBe(0.5);
    session.pressKey("leftKnee", false);
    frames(10);
    expect(session.readInput("leftKnee")).toBe(0);

    await goal(12_000);
    expect(session.getSnapshot().flow.kind).toBe("result");
    press("ArrowDown");
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "lobby" },
      mode: "obstacle",
      soloRecord: undefined,
    });
    session.dispose();
    expect(document.documentElement.dataset).not.toHaveProperty("solo");
    expect(connections).toHaveLength(0);
    expect(createRoom).not.toHaveBeenCalled();
    expect(fetchRankings).not.toHaveBeenCalled();
  });

  it("字の無いボタンにしたときは、上の手首の札にキーの字を出さず、部位の名前だけにする", async () => {
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      soloKeyLabels: false,
    });
    session.open();
    session.begin();
    await vi.advanceTimersByTimeAsync(0);
    const seats = seatsOf(session.getSnapshot());
    for (const joint of JOINTS) {
      expect(seats[joint]).toMatchObject({ showName: true, state: { kind: "joined" } });
      expect(seats[joint].key).toBeUndefined();
    }
    // キーは見せないだけで、押せば今までどおり効く
    fire("keydown", "KeyQ");
    frames(2);
    expect(session.readInput("rightHip")).toBe(0.8);
    fire("keyup", "KeyQ");
    session.dispose();
  });

  it("4人で遊ぶスクリーンはデバッグなしだとキーで関節を動かさない", async () => {
    const session = await open(undefined, "テスト", false);
    const view = session.getSnapshot();
    for (const kind of ["countdown", "playing"] as const) {
      const flow =
        kind === "countdown"
          ? {
              kind,
              players: [],
              countdownKind: "count" as const,
              step: { label: "3", untilMs: 1_000 },
            }
          : { kind, players: [] };
      expect(JOINTS.some((joint) => keyboardDrives({ ...view, flow }, joint))).toBe(false);
    }
    session.dispose();
  });

  it("名前を整えて保存し、GO! で取得した ID と入力をゴールの瞬間に送る", async () => {
    const records = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
    });
    const session = await openSolo();
    session.setSoloName("あ".repeat(11));
    expect(session.getSnapshot()).toMatchObject({ soloNameError: "名前は10文字までです" });
    session.setSoloName("　走者Ａ");
    expect(records.get("funyaoji:solo-name")).toBe("走者A");
    session.start();
    expect(startSoloPlay).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(startSoloPlay).toHaveBeenCalledWith("normal", expect.any(AbortSignal));
    game.onEnd({ outcome: "goal", timeMs: 8_000, distanceM: 10 });
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "finish" },
      ranking: { status: "loading" },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(finishSoloPlay).toHaveBeenCalledWith("play-id", {
      name: "走者A",
      timeMs: 8_000,
      inputs: soloInputs,
    });
    expect(JSON.parse(records.get("funyaoji:solo-entry:normal")!)).toEqual({
      id: 1,
      timeMs: 8_000,
    });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(session.getSnapshot().ranking).toMatchObject({
      status: "ready",
      boards: { all: { entry: soloEntry } },
    });
    session.dispose();
  });

  it("保存の返事を待つあいだにやり直しても、保存は取り消さず自分の記録を覚え、前の順位は出さない", async () => {
    const records = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
      removeItem: (key: string) => records.delete(key),
    });
    let reply!: (result: Awaited<ReturnType<typeof finishSoloPlay>>) => void;
    vi.mocked(finishSoloPlay).mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    const session = await openSolo();
    session.setSoloName("走者A");
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(8_000);
    expect(finishSoloPlay).toHaveBeenCalledTimes(1);
    session.restart();
    reply({
      status: "saved",
      entry: soloEntry,
      boards: boardsFor({ rankings: [soloEntry], entry: soloEntry }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().ranking).toEqual({ status: "idle" });
    expect(JSON.parse(records.get("funyaoji:solo-entry:normal")!)).toEqual({
      id: 1,
      timeMs: 8_000,
    });
    session.dispose();
  });

  it("断られたゴールは、載らなかったことと上位を出す", async () => {
    vi.mocked(finishSoloPlay).mockResolvedValueOnce({
      status: "rejected",
      reason: "time-mismatch",
    });
    vi.mocked(fetchSoloRankings).mockImplementation(async (mode, period) => ({
      mode,
      period,
      rankings: [soloEntry],
    }));
    const session = await openSolo();
    session.setSoloName("走者A");
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(8_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({
      ranking: { status: "ready", boards: boardsFor({ rankings: [soloEntry] }) },
      soloRankingRejected: true,
    });
    session.dispose();
  });

  it("ゴールの自己ベストを保存し、次のゴールが遅ければ更新しない", async () => {
    const records = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
    });
    const session = await openSolo();
    session.start();
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(8_000);
    const best = { kind: "goal", timeMs: 8_000 };
    expect(JSON.parse(records.get(bestKey)!)).toEqual(best);
    expect(session.getSnapshot().soloRecord).toMatchObject({ best, isNew: true, storage: "ok" });
    press("Space");
    expect(session.getSnapshot().soloRecord).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(10_000);
    expect(session.getSnapshot().soloRecord).toMatchObject({ best, isNew: false, storage: "ok" });
    expect(JSON.parse(records.get(bestKey)!)).toEqual(best);
    session.dispose();
  });

  it.each(["取得", "保存"])("localStorage の%sで例外が出ても結果を表示する", async (operation) => {
    const fail = () => {
      throw new Error("記録を使えません");
    };
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: operation === "取得" ? fail : () => ({ getItem: () => null, setItem: fail }),
    });
    try {
      const session = await openSolo();
      session.start();
      await vi.advanceTimersByTimeAsync(3_000);
      await goal(8_000);
      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "result" },
        soloRecord: { storage: "unavailable", isNew: false },
      });
      session.dispose();
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor!);
    }
  });

  it("ロビーから見本を流し、入力を受け付けず、ゴールを保存しない", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem });
    const session = await openSolo();
    const record = theoryRecord("normal")!;
    expect(session.hasDemo("normal")).toBe(true);
    session.pressKey("leftKnee", true);
    session.watchDemo();
    expect(reset).toHaveBeenLastCalledWith("normal", new RecordPlayback(record));
    expect(session.getSnapshot()).toMatchObject({
      flow: { kind: "countdown" },
      soloDemo: { timeMs: record.timeMs, exhausted: false },
    });
    expect(session.isKeyPressed("leftKnee")).toBe(false);
    expect(JOINTS.some(keyboardControls)).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    fire("keydown", "KeyQ");
    session.pressKey("leftKnee", true);
    frames(2);
    expect(session.isKeyPressed("leftKnee")).toBe(false);
    expect(inputs()).toEqual(NEUTRAL_INPUTS);
    fire("keyup", "KeyQ");
    inputs().rightHip = 0.5;
    expect(session.isJointPulled("rightHip")).toBe(true);
    expect(session.isJointPulled("leftKnee")).toBe(false);
    await goal(record.timeMs);
    expect(session.getSnapshot().soloRecord).toMatchObject({ demo: true, isNew: false });
    expect(setItem).not.toHaveBeenCalled();
    session.dispose();
  });

  it("見本の結果からやり直すと自分で走り、そのゴールを保存する", async () => {
    const setItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem });
    const session = await openSolo();
    session.watchDemo();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(theoryRecord("normal")!.timeMs);
    expect(session.getSnapshot().soloRecord).toMatchObject({ demo: true });
    session.restart();
    expect(reset).toHaveBeenLastCalledWith("normal");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(session.getSnapshot().soloDemo).toBeUndefined();
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(9_000);
    expect(session.getSnapshot().soloRecord).toMatchObject({ demo: false, isNew: true });
    expect(setItem).toHaveBeenCalledWith(bestKey, JSON.stringify({ kind: "goal", timeMs: 9_000 }));
    session.dispose();
  });

  it("プレイ中と見本の結果から、カウントダウンに戻って見本を流せる。FINISH の間は何もしない", async () => {
    const session = await openSolo();
    session.setMode("hard");
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    const record = theoryRecord("hard")!;
    session.watchDemo();
    expect(reset).toHaveBeenLastCalledWith("hard", new RecordPlayback(record));
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    await vi.advanceTimersByTimeAsync(3_000);
    game.onEnd({ outcome: "goal", timeMs: record.timeMs, distanceM: 10 });
    expect(session.getSnapshot().flow.kind).toBe("finish");
    session.watchDemo();
    press("Space");
    expect(reset).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().flow.kind).toBe("finish");
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(session.getSnapshot().flow.kind).toBe("result");
    session.watchDemo();
    expect(reset).toHaveBeenCalledTimes(3);
    expect(reset).toHaveBeenLastCalledWith("hard", new RecordPlayback(record));
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(record.timeMs);
    press("Space");
    expect(reset).toHaveBeenLastCalledWith("hard");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(session.getSnapshot().soloDemo).toBeUndefined();
    session.dispose();
  });

  it("記録が尽きてゴールできなかった見本を知らせ、ロビーに戻るまで情報を残す", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = await openSolo();
    try {
      session.watchDemo();
      await vi.advanceTimersByTimeAsync(3_000);
      game.onPlaybackExhausted?.();
      expect(session.getSnapshot().soloDemo?.exhausted).toBe(true);
      expect(error).toHaveBeenCalledWith("見本の記録が先に終わりました", { mode: "normal" });

      game.onEnd({ outcome: "fell", distanceM: 2 });
      expect(session.getSnapshot()).toMatchObject({
        flow: { kind: "result" },
        soloDemo: { exhausted: true },
        soloRecord: { demo: true, isNew: false },
      });
      expect(error).toHaveBeenLastCalledWith(
        "見本が記録どおりに走れませんでした",
        expect.objectContaining({ mode: "normal", result: { outcome: "fell", distanceM: 2 } }),
      );
      session.backToLobby();
      expect(session.getSnapshot().soloDemo).toBeUndefined();
    } finally {
      session.dispose();
      error.mockRestore();
    }
  });

  it.each(["obstacle", "station"] as const)("%s には見本が無い", async (mode) => {
    const session = await openSolo();
    session.setMode(mode);
    expect(session.hasDemo(mode)).toBe(false);
    session.watchDemo();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(reset).not.toHaveBeenCalled();
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    session.watchDemo();
    expect(session.getSnapshot().flow.kind).toBe("playing");
    expect(reset).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().soloDemo).toBeUndefined();
    session.dispose();
  });

  it("はじめる前に断られた見本を、そのあとの Space の開始に持ち越さない", async () => {
    const session = await openSolo(false);
    session.watchDemo();
    expect(reset).not.toHaveBeenCalled();
    session.begin();
    await vi.advanceTimersByTimeAsync(0);
    press("Space");
    expect(reset).toHaveBeenLastCalledWith("normal");
    expect(session.getSnapshot().flow.kind).toBe("countdown");
    expect(session.getSnapshot().soloDemo).toBeUndefined();
    session.dispose();
  });

  it("ボタンを押したまま結果に移っても、やり直した走りでは押しっぱなしにならない", async () => {
    const session = await openSolo();
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    session.pressKey("rightHip", true);
    frames(2);
    expect(session.readInput("rightHip")).toBe(0.8);
    game.onEnd({ outcome: "fell", distanceM: 2 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
    expect(session.getSnapshot().flow.kind).toBe("result");
    expect(session.isKeyPressed("rightHip")).toBe(false);
    press("Space");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot().flow.kind).toBe("playing");
    frames(10);
    expect(session.readInput("rightHip")).toBe(NEUTRAL_INPUTS.rightHip);
    session.dispose();
  });

  it("プレイ中にやり直すと、押していたボタンを離す。キーボードで押したままのキーは効き続ける", async () => {
    const session = await openSolo();
    session.start();
    await vi.advanceTimersByTimeAsync(3_000);
    session.pressKey("leftHip", true);
    fire("keydown", "KeyQ");
    session.restart();
    expect(session.isKeyPressed("leftHip")).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    frames(2);
    expect(session.readInput("leftHip")).toBe(NEUTRAL_INPUTS.leftHip);
    expect(session.readInput("rightHip")).toBe(0.8);
    fire("keyup", "KeyQ");
    session.dispose();
  });

  it("4つの関節を、参加している席として見せる", async () => {
    const session = await openSolo();
    for (const joint of JOINTS) {
      expect(seatsOf(session.getSnapshot())[joint]).toMatchObject({
        state: { kind: "joined", active: true },
        key: expect.any(String),
      });
    }
    session.dispose();
  });
});

describe("ひとりで遊ぶ：AI と走る", () => {
  const bestKey = "funyaoji:solo-best:normal";
  async function goal(timeMs: number) {
    game.onEnd({ outcome: "goal", timeMs, distanceM: 10 });
    await vi.advanceTimersByTimeAsync(FINISH_MS);
  }
  async function openSolo() {
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      demoRecords: theoryRecord,
    });
    session.open();
    session.begin();
    await vi.advanceTimersByTimeAsync(0);
    return session;
  }

  const ghostArt = { torso: { src: "ghost-torso.png", width: 0.5 } };
  const tracks = {
    normal: new GhostTrack(new Float32Array(30), new Float32Array(2), { step: 1, timeMs: 6_804 }),
    hard: new GhostTrack(new Float32Array(30), new Float32Array(2), { step: 1, timeMs: 7_446 }),
  } as Partial<Record<Mode, GhostTrack>>;
  const ghost = { art: ghostArt, track: (mode: Mode) => tracks[mode] };
  async function openGhost(records = new Map<string, string>()) {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => records.set(key, value),
    });
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      demoRecords: theoryRecord,
      ghost,
    });
    session.open();
    session.begin();
    await vi.advanceTimersByTimeAsync(0);
    return session;
  }
  const lastGhost = () => reset.mock.lastCall?.[2];

  it("札はロビーでだけ入り切りでき、ブラウザに覚え、開き直しても入ったまま", async () => {
    const records = new Map<string, string>();
    const session = await openGhost(records);
    expect(game.ghostArt).toBe(ghostArt);
    expect(session.getSnapshot().soloGhost).toBe(false);
    session.setSoloGhost(true);
    expect(session.getSnapshot().soloGhost).toBe(true);
    expect(records.get("funyaoji:solo-ghost")).toBe("on");
    session.start();
    session.setSoloGhost(false);
    expect(session.getSnapshot().soloGhost).toBe(true);
    session.dispose();
    const reopened = await openGhost(records);
    expect(reopened.getSnapshot().soloGhost).toBe(true);
    reopened.dispose();
  });

  it("覚えられないブラウザでは、切った状態で始め、入れればそのページでは効く", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("使えない");
      },
      setItem: () => {
        throw new Error("使えない");
      },
    });
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      demoRecords: theoryRecord,
      ghost,
    });
    session.open();
    session.begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().soloGhost).toBe(false);
    session.setSoloGhost(true);
    expect(session.getSnapshot().soloGhost).toBe(true);
    session.start();
    expect(lastGhost()).toBeInstanceOf(GhostTrack);
    session.dispose();
  });

  it("入れると AI と走り、その走りは自己ベストに残さない。AI のゴールを知らせる", async () => {
    const records = new Map<string, string>();
    const session = await openGhost(records);
    session.setSoloGhost(true);
    session.start();
    const track = lastGhost()!;
    expect(track).toBe(tracks.normal);
    expect(session.getSnapshot().soloGhostRun).toEqual({});
    await vi.advanceTimersByTimeAsync(3_000);
    game.onGhostGoal?.(track.goalTimeMs!);
    expect(session.getSnapshot().soloGhostRun).toEqual({ goalTimeMs: track.goalTimeMs });
    await goal(8_000);
    expect(session.getSnapshot().soloRecord).toMatchObject({
      best: undefined,
      isNew: false,
      ghost: true,
    });
    expect(records.has(bestKey)).toBe(false);
    press("Space");
    expect(lastGhost()).toBe(track);
    expect(session.getSnapshot().soloGhostRun).toEqual({});
    session.dispose();
  });

  it("見本の間は影を出さず、見本のあとに自分で走ると影が戻る。切ると次の走りから出ない", async () => {
    const session = await openGhost();
    session.setSoloGhost(true);
    session.watchDemo();
    expect(reset.mock.lastCall?.[1]).toBeInstanceOf(RecordPlayback);
    expect(lastGhost()).toBeUndefined();
    expect(session.getSnapshot().soloGhostRun).toBeUndefined();
    session.restart();
    expect(lastGhost()).toBe(tracks.normal);
    await vi.advanceTimersByTimeAsync(3_000);
    await goal(9_000);
    session.backToLobby();
    expect(session.getSnapshot().flow.kind).toBe("lobby");
    expect(session.getSnapshot().soloGhostRun).toBeUndefined();
    session.setSoloGhost(false);
    session.start();
    expect(lastGhost()).toBeUndefined();
    expect(session.getSnapshot().soloGhostRun).toBeUndefined();
    session.dispose();
  });

  it("記録の無い種目（障害物・駅）では札を出さず、入れていても影を出さない", async () => {
    const session = await openGhost();
    session.setSoloGhost(true);
    expect(session.hasGhost("normal")).toBe(true);
    expect(session.hasGhost("hard")).toBe(true);
    expect(session.hasGhost("obstacle")).toBe(false);
    expect(session.hasGhost("station")).toBe(false);
    press("ArrowDown");
    expect(session.getSnapshot().mode).toBe("obstacle");
    session.start();
    expect(lastGhost()).toBeUndefined();
    expect(session.getSnapshot().soloGhostRun).toBeUndefined();
    session.dispose();
  });

  it("ロビーで札を入れている間だけ、いまの種目の影の走りを少しずつ作る", async () => {
    const done = new Set<Mode>();
    let slices = 0;
    const prepare = vi.fn((mode: Mode) => {
      // 3回目で作り終える
      if (++slices >= 3) done.add(mode);
      return done.has(mode);
    });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
    const session = new ScreenSession({} as HTMLElement, false, undefined, undefined, {
      solo: true,
      demoRecords: theoryRecord,
      ghost: { ...ghost, prepare },
    });
    session.open();
    session.begin();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(prepare).not.toHaveBeenCalled();
    session.setSoloGhost(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(prepare.mock.calls.map(([mode]) => mode)).toEqual(["normal", "normal", "normal"]);
    // 作り終えた種目は、もう作らない。カウントダウンに入ったら止める
    session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(prepare).toHaveBeenCalledTimes(3);
    session.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("影の絵を渡さない画面（スクリーン）では、札も影も無い", async () => {
    const session = await openSolo();
    expect(session.getSnapshot().soloGhost).toBeUndefined();
    expect(session.hasGhost("normal")).toBe(false);
    session.setSoloGhost(true);
    expect(session.getSnapshot().soloGhost).toBeUndefined();
    expect(game.ghostArt).toBeUndefined();
    session.dispose();
  });
});
