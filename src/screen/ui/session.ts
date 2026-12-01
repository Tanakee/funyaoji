// スクリーンのページの React の外側。通信・入力・ゲームをつなぎ、進行（flow.ts）の遷移に合わせて副作用を起こす。
// React には、画面を変える値（view）だけを渡す。tilt のたびに state は変えない（docs/design.md の「フロントエンド」）
import { HECKLE_MAX_SHOWN, HECKLE_SHOW_MS, type HeckleStamp } from "../../shared/heckle.ts";
import * as v from "valibot";
import {
  CreateRoomError,
  createRoom,
  fetchRankings,
  fetchSoloRankings,
  finishSoloPlay,
  startSoloPlay,
} from "../../net/api.ts";
import {
  RANKING_PERIODS,
  RankingPeriod,
  TeamName,
  type CreateRoomRejected,
  type RankingBoard,
  type RankingBoards,
} from "../../shared/api.ts";
import {
  connectScreen,
  type Connection,
  type ConnectionState,
  type Latency,
  type ScreenReceived,
  type ScreenSent,
  type ScreenHandlers,
} from "../../net/client.ts";
import { COUNTDOWNS, countdownLeadMs, GO_DISPLAY_MS } from "../../shared/countdown.ts";
import {
  JOINTS,
  ROOM_CLOSED_CODE,
  type InputMethod,
  type Joint,
  type Mode,
  type PhaseMessage,
  type RejectedMessage,
} from "../../shared/messages.ts";
import {
  attachKeyboard,
  createGame,
  demoGait,
  KEYBOARD_KEYS,
  NEUTRAL_INPUTS,
  PLACEHOLDER_ART,
  type KeyboardHandle,
} from "../game/index.ts";
import type { GhostTrack } from "../game/ai/ghost.ts";
import { RecordPlayback } from "../game/ai/playback.ts";
import type { InputRecord } from "../game/ai/record.ts";
import type { UncleArt } from "../game/art.ts";
import { SOLO_PORTRAIT_FRAMING } from "../game/camera.ts";
import { PRESSED_INPUT, RELEASED_INPUT } from "../game/keyboard.ts";
import { parseSfxStyle, parseSlowmoStyle } from "../game/moments.ts";
import { parseBubbleStyle } from "../game/speech.ts";
import { parseStringStyle } from "../game/strings.ts";
import { STATION_DEPARTURE_DELAY_MS } from "../game/station-motion.ts";
import { SUPPORT } from "../game/support.ts";
import {
  tiltToInput,
  type Game,
  type GameOptions,
  type JointInputs,
  type Seats,
  type SeatView,
} from "../game/types.ts";
import { INITIAL_FLOW, isFull, reduce, type Flow, type FlowEvent } from "./flow.ts";
import { screenGate } from "./gate.ts";
import { OpsStats } from "./ops.ts";
import { prepareScreen } from "./roomConnection.ts";
import type { ResultMock } from "./resultMock.ts";
import { UsageEstimate, USAGE_FLUSH_MS } from "./usage.ts";
import { countingTransport } from "./usageTransport.ts";
import {
  clampVolume,
  DEFAULT_VOLUME,
  ScreenAudioPlayer,
  type AudioState,
  type ScreenAudio,
} from "./audio.ts";
import {
  COURSES,
  courseOf,
  DIFFICULTIES,
  difficultyOf,
  step,
  withCourse,
  withDifficulty,
  type Course,
  type Difficulty,
} from "./program.ts";
import {
  readSoloBest,
  readSoloGhost,
  recordSoloResult,
  writeSoloGhost,
  type SoloRecord,
} from "./soloBest.ts";
import { readSoloName, soloNameMessage, writeSoloEntry, writeSoloName } from "./soloRanking.ts";
import { RECONNECT_GRACE_MS } from "../../shared/room.ts";

type DemoRecord = InputRecord & { timeMs: number };

/** ひとりで遊ぶページの AI の影。track は走り始める前に1回だけ再生して作る（ai/ghost.ts の ghostTracks） */
export interface SoloGhostOptions {
  art: UncleArt;
  track: (mode: Mode) => GhostTrack | undefined;
  /** ロビーの間に、budgetMs だけ作り進める。できあがったら true */
  prepare?: (mode: Mode, budgetMs: number) => boolean;
}

/** ロビーで影の走りを少しずつ作るときの、1回の時間と間隔（ms）。描画のフレームを落とさない長さにする */
const GHOST_PREPARE_SLICE_MS = 6;
const GHOST_PREPARE_INTERVAL_MS = 40;

/**
 * ロビーの「本日の種目」の札を変えるキー（docs/game.md の「操作」）。↑ ↓ は種目、← → は「おじさん」の難しさ。
 * 種目は上下に、難しさは左右に並べているので、向きのとおりに動く
 */
const PROGRAM_KEYS: Record<string, readonly ["course" | "difficulty", 1 | -1]> = {
  ArrowUp: ["course", -1],
  ArrowDown: ["course", 1],
  ArrowLeft: ["difficulty", -1],
  ArrowRight: ["difficulty", 1],
};

async function loadRankingBoards(
  load: (period: RankingPeriod) => Promise<RankingBoard>,
): Promise<RankingBoards> {
  const [day, week, all] = await Promise.all(RANKING_PERIODS.map(load));
  return { day, week, all };
}

/** この時間のうちに tilt が届いた関節を、入力が効いている（active）とする（docs/api.md の status） */
export const ACTIVE_WINDOW_MS = 500;
/** ゴールしてから結果の画面に移るまで、FINISH を出す時間 */
export const FINISH_MS = 2_000;
/** ルームからランキングへの保存の返事を待つ時間 */
const RANKING_TIMEOUT_MS = 10_000;
/** status を送る間隔の上限。変わらなくてもこの間隔で送る */
const STATUS_INTERVAL_MS = 1_000;
/** active の集合が変わったかを調べる間隔 */
const ACTIVE_CHECK_MS = 100;
/**
 * 抜けたスマホを待つ時間。サーバーが関節を予約する時間と同じ（docs/game.md の「切断と、つなぎ直し」）。
 * サーバーは予約が切れたことを知らせないので、スクリーンが、関節が room から抜けたときから数える
 */
export const RECONNECT_WAIT_MS = RECONNECT_GRACE_MS;
/** 遊び方から自動で進むまでの時間。4人そろっていなければ引き続き待つ */
export const HOWTO_AUTO_ADVANCE_MS = 30_000;
/** つなぎ直しを待つあいだ、その関節に書く入力。傾き 0 と同じ */
const ABSENT_INPUT = tiltToInput(0);
const AUTO_TEAM_NUMBER_KEY = "funyaoji:auto-team-number";
const AUTO_TEAM_NUMBER_MAX = 999;

/** 空のチーム名（空白だけを含む）。開始のときに自動で名前を付ける */
/** チーム名を外したときの値 */
const NO_TEAM_NAME = {
  teamNameInput: "",
  teamNameError: undefined,
  teamName: undefined,
  teamNameEditing: false,
} as const satisfies Partial<ScreenView>;

const isBlankTeamName = (input: string): boolean => input.normalize("NFKC").trim() === "";

/** 自動で付けるチーム名 */
/**
 * ひとりで遊ぶページで、距離・タイム・道のりを Canvas に描かず、外（SoloHud）に出す画面。縦向きと、568×320 のような幅の狭い横向き。
 * 幅の狭い横向きでは、Canvas の左上と右上に描くと、上から下りる手に重なる。solo.css の同じ条件とそろえる
 */
export const SOLO_HUD_OUTSIDE_QUERY =
  "(orientation: portrait), (orientation: landscape) and (max-height: 480px) and (max-width: 700px)";

const matches = (query: string) => () => matchMedia(query).matches;

/**
 * ひとりで遊ぶページだけで渡す描き方。縦向きは縦長の画面に合わせて寄って映し、縦向きと幅の狭い横向きは距離とタイムを Canvas の外に出す。
 * 向きは遊んでいる途中でも変わるので、描くたびに見る
 */
export function soloViewOptions(
  portrait: () => boolean = matches("(orientation: portrait)"),
  hudOutside: () => boolean = matches(SOLO_HUD_OUTSIDE_QUERY),
): Pick<GameOptions, "hideHud" | "framing"> {
  return {
    hideHud: hudOutside,
    framing: () => (portrait() ? SOLO_PORTRAIT_FRAMING : undefined),
  };
}

export function formatAutoTeamName(number: number): string {
  // 3桁の番号は空白を省き、チーム名の10文字に収める
  return `町内会チーム${number < 100 ? " " : ""}${number}号`;
}

export type RoomState =
  | { status: "creating" }
  | { status: "solo" }
  | {
      status: "failed";
      message: string;
      /** サーバーが理由を付けて断ったとき（429）だけ */
      reason?: CreateRoomRejected["reason"];
    }
  | {
      status: "ready";
      roomCode: string;
      connection: ConnectionState;
      /** 断られた理由。断られたときだけ */
      rejected?: RejectedMessage["reason"];
    };

export type GameState = "loading" | "ready" | "failed";

/**
 * 1人で確かめるためのデバッグ操作の状態（docs/game.md の「操作」）。
 * enabled は URL に ?debug があるとき。autoplay はお手本の歩き方で、スマホのいない関節を動かす
 */
export interface DebugState {
  enabled: boolean;
  autoplay: boolean;
}

/** 画面に出す値。変わったときだけ新しいオブジェクトにする */
export interface ScreenView {
  solo: boolean;
  soloName?: string;
  soloNameInput: string;
  soloNameError?: string;
  /** ひとりで遊ぶとき、今回のゴールがランキングに載らなかった（断られた・送れなかった） */
  soloRankingRejected?: boolean;
  /** ひとりで遊ぶとき、上の手首の札にキーの字を出すか（無いときは出す）。指で触る端末で、字の無いボタンにしたときは出さない */
  soloKeyLabels?: boolean;
  soloRecord?: SoloRecord & { demo: boolean; ghost?: boolean };
  soloDemo?: { timeMs: number; exhausted: boolean };
  /** ひとりで遊ぶとき、ロビーの「AI と走る」の札を入れているか */
  soloGhost?: boolean;
  /** いまの走りに AI の影がいるとき。goalTimeMs は、影がゴールしたらそのタイム */
  soloGhostRun?: { goalTimeMs?: number };
  room: RoomState;
  flow: Flow;
  /** 遊び方の残り秒数（切り上げ）。遊び方を出している間だけ持つ */
  howtoRemainingSec: number | undefined;
  /** プレイが始まった直後だけ重ねる合図 */
  startLabel?: string;
  /** 接続中のスマホの関節（room の joints） */
  joints: readonly Joint[];
  /** 直近 0.5 秒に tilt が届いた関節 */
  active: readonly Joint[];
  /** つなぎ直しを待っている関節と、待つ残り秒数（切り上げ。1秒に1回だけ変わる） */
  absent: Readonly<Partial<Record<Joint, number>>>;
  /** room の joints から抜けてから、予約が切れるまでの秒数（切り上げ） */
  reserved: Readonly<Partial<Record<Joint, number>>>;
  game: GameState;
  /** ゲームの読み込みが終わった割合（0〜1） */
  loadProgress: number;
  /** 「はじめる」を押したか。押すまでは、開始・やり直しを受け付けない */
  started: boolean;
  /** モード（docs/game.md の「モード」）。ロビーでだけ変えられ、プレイを始めるときの phase でスマホに知らせる */
  mode: Mode;
  /** 操作方法（docs/game.md の「操作方法」）。ロビーでだけ変えられ、phase でスマホに知らせる */
  input: InputMethod;
  /** 野次が玉入れの玉を投げられるか（docs/game.md の「玉入れの玉」）。ロビーでだけ変えられ、プレイを始めるときの phase でスマホに知らせる */
  balls: boolean;
  debug: DebugState;
  opsOpen: boolean;
  audio: AudioState;
  /** 転倒・座り込みで、おじさんが吹き出しで言ったセリフ。次の走りかロビーで消す */
  speech: string | undefined;
  ranking: { status: "idle" | "loading" | "failed" } | { status: "ready"; boards: RankingBoards };
  rankingPeriod: RankingPeriod;
  /** 入力中のチーム名。正規化前の文字列を保ち、日本語の変換を妨げない */
  teamNameInput: string;
  teamNameError: string | undefined;
  /** ランキングに使う名前。入力を正規化するか、空欄なら開始時に付ける */
  teamName: string | undefined;
  /** ロビーの「出場チーム」の欄を、運営が開いて打っている間 */
  teamNameEditing: boolean;
  recreation: { status: "idle" | "creating" | "closing" } | { status: "failed"; message: string };
  /** 画面に出している野次のスタンプ。古い順。プレイ中だけ持つ */
  heckles: readonly ShownHeckle[];
}

/** 画面に出している野次のスタンプ1つ。x・y は画面の幅と高さに対する割合（0〜1）、tilt は傾き（度） */
export interface ShownHeckle {
  id: number;
  stamp: HeckleStamp;
  x: number;
  y: number;
  tilt: number;
}

/** ゲームの用意ができたら、ひとりで遊ぶときか、サーバーにつながっているときに操作できる */
export function canOperate(view: ScreenView): boolean {
  if (view.room.status === "solo") return view.game === "ready";
  return (
    view.game === "ready" &&
    view.room.status === "ready" &&
    view.room.connection.status === "open" &&
    view.recreation.status !== "creating" &&
    view.recreation.status !== "closing"
  );
}

/**
 * キーボードで動かす関節か（docs/game.md の「関節の入力」）。カウントダウンとプレイ中の、スマホのいない関節だけ。
 * プレイを始めたスマホの関節（つなぎ直しを待っているものも）と、いまスマホがつながっている関節は動かさない。
 * お手本を入れている間は、お手本に任せる。画面のキーの案内も、これに合わせて出す
 */
export function keyboardDrives(view: ScreenView, joint: Joint): boolean {
  const { flow, joints, debug } = view;
  if (view.solo) {
    return (
      !view.soloDemo &&
      (flow.kind === "lobby" || flow.kind === "countdown" || flow.kind === "playing")
    );
  }
  return (
    debug.enabled &&
    (flow.kind === "countdown" || flow.kind === "playing") &&
    !flow.players.includes(joint) &&
    !joints.includes(joint) &&
    !debug.autoplay
  );
}

/**
 * 画面の上の席の見せ方（docs/screens.md の「糸」）。カウントダウンとプレイ中は、開始したスマホのつなぎ直しを待つ
 * 残り秒数（absent）を、それ以外では room から抜けてからの残り秒数（reserved）を出す
 */
export function seatsOf(view: ScreenView): Seats {
  const { flow } = view;
  const moveName = flow.kind === "howto";
  const showName = flow.kind === "lobby" || moveName;
  const inRun = flow.kind === "countdown" || flow.kind === "playing";
  const seatOf = (joint: Joint): SeatView => {
    // ひとりで遊ぶときは4つの関節をずっと自分が動かすので、参加している席として色を付ける
    if (view.solo) {
      return {
        showName: true,
        moveName: false,
        ready: false,
        state: { kind: "joined", active: true },
        key: view.soloKeyLabels === false ? undefined : KEYBOARD_KEYS[joint].label,
      };
    }
    if (view.joints.includes(joint)) {
      return {
        showName,
        moveName,
        ready: moveName && flow.ready.includes(joint),
        state: { kind: "joined", active: view.active.includes(joint) },
      };
    }
    const remainingSec = inRun
      ? flow.players.includes(joint)
        ? view.absent[joint]
        : undefined
      : view.reserved[joint];
    if (remainingSec !== undefined) {
      return { showName, moveName, ready: false, state: { kind: "reserved", remainingSec } };
    }
    const key = keyboardDrives(view, joint) ? KEYBOARD_KEYS[joint].label : undefined;
    return { showName, moveName, ready: false, state: { kind: "empty" }, key };
  };
  return {
    leftKnee: seatOf("leftKnee"),
    leftHip: seatOf("leftHip"),
    rightKnee: seatOf("rightKnee"),
    rightHip: seatOf("rightHip"),
  };
}

function sameSeat(a: SeatView, b: SeatView): boolean {
  if (
    a.showName !== b.showName ||
    a.key !== b.key ||
    a.moveName !== b.moveName ||
    a.ready !== b.ready
  )
    return false;
  switch (a.state.kind) {
    case "empty":
      return b.state.kind === "empty";
    case "joined":
      return b.state.kind === "joined" && a.state.active === b.state.active;
    case "reserved":
      return b.state.kind === "reserved" && a.state.remainingSec === b.state.remainingSec;
  }
}

/** 確かめるための情報。tilt のたびに書き換える。React の state ではないので、読む側が間引いて読む */
export interface DebugInfo {
  tilts: Partial<Record<Joint, { seq: number; angle: number }>>;
  latency: Partial<Record<Joint, Latency>>;
}

export class ScreenSession {
  readonly debug: DebugInfo = { tilts: {}, latency: {} };
  readonly ops = new OpsStats();
  private readonly usage = new UsageEstimate(Date.now(), () => globalThis.localStorage);
  private readonly transport = countingTransport(this.usage);
  private usageTimer: ReturnType<typeof setInterval> | undefined;
  /** 毎フレーム、ゲームが読む入力。tilt とキーボードが書く */
  private readonly inputs: JointInputs = { ...NEUTRAL_INPUTS };
  private view: ScreenView = {
    solo: false,
    soloNameInput: "",
    room: { status: "creating" },
    flow: INITIAL_FLOW,
    howtoRemainingSec: undefined,
    joints: [],
    active: [],
    absent: {},
    reserved: {},
    game: "loading",
    loadProgress: 0,
    started: false,
    mode: "normal",
    input: "tilt",
    balls: true,
    audio: { ready: false, muted: false, unavailable: false, volume: DEFAULT_VOLUME },
    recreation: { status: "idle" },
    debug: { enabled: false, autoplay: false },
    opsOpen: false,
    speech: undefined,
    ranking: { status: "idle" },
    rankingPeriod: "day",
    teamNameInput: "",
    teamNameError: undefined,
    teamName: undefined,
    teamNameEditing: false,
    heckles: [],
  };
  private readonly listeners = new Set<() => void>();
  /** 野次のスタンプの番号と、消すタイマー */
  private nextHeckleId = 0;
  private readonly heckleTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private game: Game | undefined;
  private seats: Seats | undefined;
  private connection: Connection<ScreenSent> | undefined;
  /** null は今の接続で未送信。undefined は名前がないと送信済み */
  private lastSentTeamName: string | undefined | null = null;
  /**
   * 「出場チーム」の欄を開く前の名前と、開いている間にスマホから届いた最後の名前。
   * 欄を取りやめたときに使う（beginTeamNameEdit・endTeamNameEdit）
   */
  private teamNameEdit:
    | {
        before: Pick<ScreenView, "teamNameInput" | "teamNameError" | "teamName">;
        received?: string;
      }
    | undefined;
  private roomGeneration = 0;
  private roomEnded = false;
  private readonly lifetime = new AbortController();
  private roomClose: { resolve: () => void; reject: (error: Error) => void } | undefined;
  /** 関節ごとに最後に tilt が届いた時刻（performance.now()） */
  private readonly lastTiltAt = new Map<Joint, number>();
  /** room の joints から抜けた関節と、抜けた時刻（performance.now()）。RECONNECT_WAIT_MS のあいだ持つ */
  private readonly left = new Map<Joint, number>();
  private howtoDeadline: number | undefined;
  /** 再接続前の参加者で遊び方を終えないよう、次の room を待つ */
  private waitingForHowtoRoom = false;
  private countdownTimer: ReturnType<typeof setTimeout> | undefined;
  /** もっとふにゃふにゃのカウントダウンで、支え糸を切る予約（開始の合図の SUPPORT.cut.beforeStartMs 前） */
  private supportCutTimer: ReturnType<typeof setTimeout> | undefined;
  /** 駆け込み乗車で、転倒・座り込みのあと電車が出るときに鳴らす発車ベルの予約。すぐやり直したら鳴らさない */
  private departureBellTimer: ReturnType<typeof setTimeout> | undefined;
  /** カウントダウンの最初の表示（「3」「よーい」）を出す時刻（performance.now()） */
  private countdownStartedAt = 0;
  /**
   * プレイを始めた関節のうち、room から抜けて、つなぎ直しを待っているもの。
   * since は抜けたとき（performance.now()）、timer は RECONNECT_WAIT_MS 後に結果を出す予約
   */
  private readonly absent = new Map<
    Joint,
    { since: number; timer: ReturnType<typeof setTimeout> }
  >();
  private statusTimer: ReturnType<typeof setInterval> | undefined;
  private lastStatus = { key: "", at: -Infinity };
  private keyboard: KeyboardHandle | undefined;
  private autoTeamNumber = 0;
  private autoTeamStorageAvailable = true;
  private disposed = false;
  private soloRankingAbort?: AbortController;
  private soloPlayId?: Promise<string | undefined>;
  /** ルームからのゴールへの返事を待っている結果の画面。timeMs は送った result の timeMs で、返事がどのゴールへのものかを見分ける */
  private pendingRanking:
    | {
        flow: Extract<Flow, { kind: "result" }>;
        timeMs: number;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  /** お手本の今の値。デバッグのときだけ、毎フレーム更新する */
  private demo: JointInputs = { ...NEUTRAL_INPUTS };
  /** プレイが始まった時刻（performance.now()）。お手本の時間はここから数える */
  private playStartedAt = 0;
  /** 見本を見る操作で、次のカウントダウンに渡す記録 */
  private nextDemo: DemoRecord | undefined;
  /** 指やマウスでつかまれている関節。お手本より、つかんでいる手を優先する */
  private readonly grabbed = new Set<Joint>();
  private frame = 0;
  /** 操作方法を変えたが、まだサーバーに届けられていない。つながったら、ロビーの phase で送り直す */
  private inputUnsent = false;

  private readonly stage: HTMLElement;
  private readonly audio: ScreenAudio;
  private readonly mock: ResultMock | undefined;
  private readonly demoRecords?: (mode: Mode) => DemoRecord | undefined;
  private readonly ghost?: SoloGhostOptions;
  private ghostPrepareTimer: ReturnType<typeof setTimeout> | undefined;
  /** ロビーで作り終えたモード */
  private readonly ghostPrepared = new Set<Mode>();

  constructor(
    stage: HTMLElement,
    debugEnabled = new URLSearchParams(location.search).has("debug"),
    audio?: ScreenAudio,
    mock?: ResultMock,
    options: {
      solo?: boolean;
      soloKeyLabels?: boolean;
      demoRecords?: (mode: Mode) => DemoRecord | undefined;
      /** AI の影の絵と走り。渡すと、ロビーの「AI と走る」を使える */
      ghost?: SoloGhostOptions;
    } = {},
  ) {
    this.stage = stage;
    this.mock = mock;
    const solo = options.solo ?? false;
    this.demoRecords = solo ? options.demoRecords : undefined;
    this.ghost = solo ? options.ghost : undefined;
    this.audio = audio ?? new ScreenAudioPlayer((state) => this.update({ audio: state }));
    const query = new URLSearchParams(globalThis.location?.search);
    const period = query.get("period");
    const soloName = solo ? readSoloName(() => globalThis.localStorage) : undefined;
    this.view = {
      ...this.view,
      solo,
      soloName,
      soloNameInput: soloName ?? "",
      rankingPeriod: v.is(RankingPeriod, period) ? period : "day",
      ...(options.soloKeyLabels === false ? { soloKeyLabels: false } : {}),
      ...(this.ghost ? { soloGhost: readSoloGhost(() => globalThis.localStorage) } : {}),
      mode: query.get("stage") === "station" ? "station" : "normal",
      debug: { enabled: !solo && debugEnabled, autoplay: false },
    };
  }

  // useSyncExternalStore に渡す
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly getSnapshot = (): ScreenView => this.view;

  setRankingPeriod(rankingPeriod: RankingPeriod): void {
    this.update({ rankingPeriod });
  }

  toggleOps(): void {
    this.update({ opsOpen: !this.view.opsOpen });
  }

  gamePerf() {
    return this.game?.perf();
  }

  /** いまの距離とタイム。ひとりで遊ぶページの縦向きで、Canvas の外に出す */
  gameHud() {
    return this.game?.hud();
  }

  usageEstimate() {
    return this.usage.read(Date.now());
  }

  private readonly flushUsage = (): void => this.usage.flush(Date.now());

  /** 名前を編集できるのはロビーだけ。プレイ中と結果の名前は書き換えない */
  setTeamName(teamNameInput: string): void {
    if (this.view.flow.kind !== "lobby") return;
    if (isBlankTeamName(teamNameInput)) {
      this.update({ teamNameInput, teamNameError: undefined, teamName: undefined });
      return;
    }
    const result = v.safeParse(TeamName, teamNameInput);
    this.update({
      teamNameInput,
      teamNameError: result.success ? undefined : result.issues[0].message,
      teamName: result.success ? result.output : undefined,
    });
  }

  /**
   * ロビーの「出場チーム」の欄を開く。閉じるまでは、スマホから届いた名前で欄の中身を変えず、
   * 打っている途中の名前もスマホに送らない
   */
  beginTeamNameEdit(): void {
    if (this.view.flow.kind !== "lobby" || this.teamNameEdit) return;
    const { teamNameInput, teamNameError, teamName } = this.view;
    this.teamNameEdit = { before: { teamNameInput, teamNameError, teamName } };
    this.update({ teamNameEditing: true });
  }

  /**
   * 「出場チーム」の欄を閉じる。commit（Enter・欄の外のクリック）は打った名前で確定する。
   * cancel（Esc）は打った名前を取りやめ、開いている間にスマホから届いた名前があればそれに、無ければ開く前の名前に戻す。
   * 何も変えずに閉じたときも、届いた名前にする
   */
  endTeamNameEdit(how: "commit" | "cancel"): void {
    const edit = this.teamNameEdit;
    if (!edit) return;
    this.teamNameEdit = undefined;
    const unchanged = this.view.teamNameInput === edit.before.teamNameInput;
    if (how === "cancel" || unchanged) this.update(edit.before);
    if ((how === "cancel" || unchanged) && edit.received !== undefined)
      this.receiveTeamName(edit.received);
    this.update({ teamNameEditing: false });
  }

  /** スマホから届いた名前を、スクリーンで入力した名前と同じに扱う */
  private receiveTeamName(name: string): void {
    const { teamName, teamNameInput } = this.view;
    // 自動で付けた名前をそのまま決め直したときは、入力した名前にしない（入力欄は空のまま）
    if (teamNameInput === "" && name === teamName) return;
    this.setTeamName(name);
  }

  /**
   * モードを変える。変えられるのはロビーだけ。スマホとサーバーには、プレイを始めるときの phase（playing）で届く。
   * ロビーの phase には載せない（スマホはロビーでモードを使わない）
   */
  setMode(mode: Mode): void {
    if (this.view.flow.kind !== "lobby" || mode === this.view.mode) return;
    this.update({ mode });
    // 練習もプレイ中と同じ関節のモーターで動かすので、吊ったおじさんを選んだモードで作り直す
    this.game?.practice(mode);
  }

  /** ロビーの「本日の種目」の札で、種目を変える。難しさは、その種目で選べれば残す（program.ts の withCourse） */
  setCourse(course: Course): void {
    this.setMode(withCourse(this.view.mode, course));
  }

  /** ロビーの「本日の種目」の札の「おじさん」の段で、難しさを変える。障害物競走では、もっとふにゃふにゃを選べない */
  setDifficulty(difficulty: Difficulty): void {
    this.setMode(withDifficulty(this.view.mode, difficulty));
  }

  /**
   * 操作方法を変える。変えられるのはロビーだけ。参加中のスマホは、ロビーの phase を受け取るとすぐに切り替える。
   * つながっていなければ、つながったときに送り直す
   */
  setInputMethod(input: InputMethod): void {
    if (this.view.flow.kind !== "lobby" || input === this.view.input) return;
    this.update({ input });
    this.inputUnsent = !this.sendLobby();
  }

  /** 野次が玉を投げられるかを変える。変えられるのはロビーだけ。スマホには、次のプレイの phase で知らせる */
  setBalls(balls: boolean): void {
    if (this.view.flow.kind !== "lobby" || balls === this.view.balls) return;
    this.update({ balls });
  }

  /** 野次の玉を投げる。玉ありのプレイ中（GO! のあと）だけ。デバッグの「玉を投げる」も呼ぶ */
  throwBall(): void {
    if (this.view.flow.kind !== "playing" || !this.view.balls) return;
    this.game?.throwBall();
  }

  /** ロビーの phase を、いまの操作方法で送る */
  private sendLobby(): boolean {
    return this.send({ type: "phase", phase: "lobby", input: this.view.input });
  }

  /** ルームを作ってつなぎ、ゲームを作る。ページに1回だけ呼ぶ */
  open(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("click", this.unlockAudio, true);
    if (this.view.solo) {
      this.update({ room: { status: "solo" } });
      document.documentElement.dataset.solo = "";
      this.keyboard = attachKeyboard(this.inputs, this.isKeyboardControlled);
      this.frame = requestAnimationFrame(this.onFrame);
      void this.openGame();
      return;
    }
    window.addEventListener("pagehide", this.flushUsage);
    this.flushUsage();
    this.usageTimer = setInterval(this.flushUsage, USAGE_FLUSH_MS);
    if (this.view.debug.enabled) {
      this.keyboard = attachKeyboard(this.inputs, this.isKeyboardControlled);
      // CSS が、ゲームの下にデバッグの操作の場所を空ける
      document.documentElement.dataset.debug = "";
      this.frame = requestAnimationFrame(this.onFrame);
    }
    const mock = this.mock;
    if (mock) {
      this.update({
        started: true,
        room: { status: "ready", roomCode: "K7Q2", connection: { status: "open" } },
        joints: mock.joints,
        mode: mock.mode,
        teamName: mock.teamName,
        teamNameInput: mock.teamName,
        speech: mock.speech,
        flow: { kind: "result", result: mock.result, players: JOINTS },
        ranking: { status: "ready", boards: mock.boards },
      });
      void this.openGame();
      return;
    }
    this.statusTimer = setInterval(this.checkActive, ACTIVE_CHECK_MS);
    void this.openGame();
    void this.openRoom();
  }

  /** 「はじめる」。音と全画面は、押した操作の中で呼ぶ必要があるので、画面の側で済ませる */
  begin(): void {
    this.update({ started: true });
  }

  dispose(): void {
    this.disposed = true;
    this.cancelSoloRanking();
    clearTimeout(this.pendingRanking?.timer);
    this.pendingRanking = undefined;
    this.lifetime.abort();
    this.roomClose?.reject(new Error("画面を閉じました"));
    this.keyboard?.detach();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("click", this.unlockAudio, true);
    window.removeEventListener("pagehide", this.flushUsage);
    this.audio.dispose();
    clearInterval(this.statusTimer);
    clearTimeout(this.countdownTimer);
    clearTimeout(this.supportCutTimer);
    clearTimeout(this.departureBellTimer);
    clearTimeout(this.ghostPrepareTimer);
    this.clearAbsent();
    this.clearHeckles();
    cancelAnimationFrame(this.frame);
    if (this.view.debug.enabled) delete document.documentElement.dataset.debug;
    this.connection?.close();
    clearInterval(this.usageTimer);
    if (this.view.solo) delete document.documentElement.dataset.solo;
    else this.flushUsage();
    this.game?.destroy();
  }

  private async openGame(): Promise<void> {
    try {
      const query = this.view.debug.enabled ? new URLSearchParams(location.search) : undefined;
      const usePlaceholder = query?.get("art") === "placeholder";
      const bubbleStyle = parseBubbleStyle(query?.get("bubble") ?? null);
      // 糸の見た目は本番の画面で見比べるため、?debug が無くても ?string= で切り替えられる
      const stringStyle = parseStringStyle(new URLSearchParams(location.search).get("string"));
      const slowmoStyle = parseSlowmoStyle(query?.get("slowmo") ?? null);
      const sfxStyle = parseSfxStyle(query?.get("sfx") ?? null);
      const game = await createGame({
        container: this.stage,
        inputs: this.inputs,
        // 転倒・座り込みの音は、結果に移る前の、終わった瞬間に鳴らす。座り込みは「ドサッ」の音にする
        onImpact: (outcome) => {
          this.audio.play(outcome);
          if (this.view.mode !== "station") return;
          clearTimeout(this.departureBellTimer);
          this.departureBellTimer = setTimeout(
            () => this.audio.play("stationDeparture"),
            STATION_DEPARTURE_DELAY_MS,
          );
        },
        // ハードルが倒れて地面に当たる音（合成音だけ）
        onHurdleDown: () => this.audio.play("hurdle"),
        onGhostGoal: (goalTimeMs) => {
          if (this.view.soloGhostRun) this.update({ soloGhostRun: { goalTimeMs } });
        },
        onPlaybackExhausted: () => {
          const { soloDemo, mode } = this.view;
          if (!soloDemo) return;
          console.error("見本の記録が先に終わりました", { mode });
          this.update({ soloDemo: { ...soloDemo, exhausted: true } });
        },
        onEnd: (result, speech) => {
          if (this.view.flow.kind !== "playing") return;
          this.update({ speech });
          this.dispatch({ type: "ended", result });
        },
        ...(usePlaceholder ? { art: PLACEHOLDER_ART } : {}),
        ...(this.ghost ? { ghostArt: this.ghost.art } : {}),
        ...(bubbleStyle === undefined ? {} : { bubbleStyle }),
        ...(stringStyle === undefined ? {} : { stringStyle }),
        ...(slowmoStyle === undefined ? {} : { slowmoStyle }),
        ...(sfxStyle === undefined ? {} : { sfxStyle }),
        // ひとりで遊ぶページの縦向きは、縦長の画面に合わせて寄って映す。縦向きと幅の狭い横向きは、距離とタイムを Canvas の外に出す（solo.css）
        ...(this.view.solo ? soloViewOptions() : {}),
        onProgress: (loadProgress) => this.update({ loadProgress }),
      });
      if (this.disposed) return game.destroy();
      this.game = game;
      if (this.mock) {
        game.reset(this.view.mode);
        game.stop({ showResult: true });
      } else if (this.view.flow.kind === "lobby") game.practice(this.view.mode);
      this.update({ game: "ready" });
    } catch (error) {
      console.error("ゲームを作れませんでした", error);
      this.update({ game: "failed" });
    }
  }

  private async openRoom(): Promise<void> {
    let created: Awaited<ReturnType<typeof createRoom>>;
    try {
      this.usage.record("http", Date.now(), 2);
      created = await createRoom(this.lifetime.signal);
    } catch (error) {
      if (this.disposed) return;
      this.update({
        room: {
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
          reason: error instanceof CreateRoomError ? error.reason : undefined,
        },
      });
      return;
    }
    if (this.disposed) return;
    const { roomCode, screenToken } = created;
    this.update({ room: { status: "ready", roomCode, connection: { status: "connecting" } } });
    const generation = ++this.roomGeneration;
    this.connection = connectScreen(roomCode, this.roomHandlers(generation), {
      baseUrl: location.href,
      screenToken,
      transport: this.transport,
    });
  }

  /** 古い接続の遅い通知が、新ルームの状態を上書きしないようにする。 */
  private roomHandlers(generation: number): ScreenHandlers {
    const current = () => !this.disposed && generation === this.roomGeneration;
    return {
      onStateChange: (connection) => {
        if (!current()) return;
        if (connection.status !== "open" && this.view.flow.kind === "howto")
          this.waitingForHowtoRoom = true;
        if (connection.status === "closed" && connection.code === ROOM_CLOSED_CODE)
          this.onRoomClosed();
        if (connection.status === "open") {
          this.lastSentTeamName = null;
          // 切れていた間に同じ関節へ別のスマホが入ることがある
          this.resetOpsJoints();
        }
        this.updateRoom(
          connection.status === "open" ? { connection, rejected: undefined } : { connection },
        );
        if (connection.status === "open") {
          this.flushInput();
          // 切れている間に席に入った新しい人へ、前の人の準備OK を渡さないよう、空にして送り直す。
          // 押していたスマホは、自分の関節が無い howto を受けて ready を送り直す（docs/api.md の「ready」）
          if (this.view.flow.kind === "howto") this.dispatch({ type: "howto", ready: [] });
        }
      },
      onLatency: (latency) => {
        if (!current()) return;
        this.debug.latency = latency;
        const now = performance.now();
        for (const joint of JOINTS) {
          const latest = latency[joint]?.latest;
          if (latest != null) this.ops.recordLatency(joint, latest, now);
        }
      },
      onMessage: (message) => {
        if (current()) this.onMessage(message);
      },
    };
  }

  /** 作成・接続に失敗したら旧ルームを続ける。終了の受け付けを確かめてから切り替える。 */
  async recreateRoom(): Promise<void> {
    if (
      this.mock ||
      this.disposed ||
      this.view.room.status !== "ready" ||
      this.view.room.connection.status !== "open" ||
      this.view.recreation.status === "creating" ||
      this.view.recreation.status === "closing"
    )
      return;
    this.update({ recreation: { status: "creating" } });
    let prepared: Awaited<ReturnType<typeof prepareScreen>> | undefined;
    try {
      this.usage.record("http", Date.now(), 2);
      const { roomCode, screenToken } = await createRoom(this.lifetime.signal);
      if (this.disposed) return;
      prepared = await prepareScreen(roomCode, screenToken, this.lifetime.signal, this.transport);
      if (this.disposed) {
        prepared.discard();
        return;
      }
      if (prepared.connection.state.status !== "open")
        throw new Error("新しいルームとの接続が切れました。もう一度操作してください");
      this.update({ recreation: { status: "closing" } });
      await this.closeCurrentRoom();
      if (this.disposed) {
        prepared.discard();
        return;
      }
      const generation = ++this.roomGeneration;
      this.roomEnded = false;
      this.connection?.close();
      this.connection = undefined;
      this.lastSentTeamName = null;
      this.teamNameEdit = undefined;
      clearTimeout(this.countdownTimer);
      clearTimeout(this.supportCutTimer);
      this.howtoDeadline = undefined;
      this.waitingForHowtoRoom = false;
      this.clearAbsent();
      this.left.clear();
      this.lastTiltAt.clear();
      this.resetOpsJoints();
      this.grabbed.clear();
      Object.assign(this.inputs, NEUTRAL_INPUTS);
      this.keyboard?.reset();
      this.game?.practice(this.view.mode);
      this.audio.setPlaying(false);
      this.lastStatus = { key: "", at: -Infinity };
      this.update({
        room: { status: "ready", roomCode, connection: prepared.connection.state },
        flow: INITIAL_FLOW,
        howtoRemainingSec: undefined,
        speech: undefined,
        joints: [],
        active: [],
        absent: {},
        reserved: {},
        // 入れた名前も自動で付けた名前も、前のルームのチームのものなので外す
        ...NO_TEAM_NAME,
        debug: { ...this.view.debug, autoplay: false },
        recreation: { status: "idle" },
      });
      this.connection = prepared.connection;
      prepared.activate(this.roomHandlers(generation));
      // 新しいルームのスマホは傾きから始める。カメラを選んでいれば知らせる
      this.inputUnsent = this.view.input !== "tilt";
      this.flushInput();
    } catch (error) {
      prepared?.discard();
      if (!this.disposed)
        this.update({
          recreation: {
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
          },
        });
    }
  }

  private resetOpsJoints(): void {
    this.debug.tilts = {};
    this.debug.latency = {};
    this.ops.reset();
  }

  /** 届けられていない操作方法を、ロビーのあいだだけ送り直す */
  private flushInput(): void {
    if (this.inputUnsent && this.view.flow.kind === "lobby") this.inputUnsent = !this.sendLobby();
  }

  private onRoomClosed(): void {
    if (!this.roomEnded) {
      this.roomEnded = true;
      clearTimeout(this.countdownTimer);
      clearTimeout(this.supportCutTimer);
      this.clearAbsent();
      this.game?.stop();
      this.audio.setPlaying(false);
    }
    this.roomClose?.resolve();
  }

  private async closeCurrentRoom(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.roomClose = { resolve, reject };
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "旧ルームの終了を確認できませんでした。接続を確認して、もう一度操作してください",
              ),
            ),
          10_000,
        );
        if (!this.connection?.send({ type: "close-room" }))
          reject(new Error("旧ルームにつながっていません。接続を待って、もう一度操作してください"));
      });
    } finally {
      clearTimeout(timer);
      this.roomClose = undefined;
    }
  }

  // 受信。tilt の順番の整理（TiltSequencer）は connectScreen がしてから渡す
  private onMessage(message: ScreenReceived): void {
    switch (message.type) {
      case "room-closed":
        this.onRoomClosed();
        break;
      case "room":
        this.onRoom(message.joints, message.vacated);
        break;
      case "phase":
        this.onPhase(message);
        break;
      case "ranking-saved":
      case "ranking-rejected":
        // 前のゴールへの返事が遅れて届いても、いまの結果に出さない
        if (
          this.pendingRanking?.flow === this.view.flow &&
          this.pendingRanking.timeMs === message.timeMs
        ) {
          clearTimeout(this.pendingRanking.timer);
          this.pendingRanking = undefined;
          this.update({
            ranking:
              message.type === "ranking-saved"
                ? { status: "ready", boards: message.boards }
                : { status: "failed" },
          });
        }
        break;
      case "rejected":
        // 終了通知の前に回線が切れても、再接続で no-room になれば終了済みと分かる。
        if (message.reason === "no-room") this.roomClose?.resolve();
        this.updateRoom({ rejected: message.reason });
        break;
      case "start":
        if (this.view.flow.kind === "lobby" && isFull(this.view.joints)) this.start();
        break;
      case "set-team-name":
        if (this.mock || this.view.flow.kind !== "lobby") break;
        // 運営が欄を開いて打っている間は、欄の中身を変えずに覚えておき、取りやめたときに使う
        if (this.teamNameEdit) this.teamNameEdit.received = message.name;
        else this.receiveTeamName(message.name);
        break;
      case "ready":
        this.dispatch({ type: "ready", joint: message.joint });
        this.checkHowto(performance.now());
        break;
      case "howto":
        this.dispatch({ type: "howto", ready: message.ready });
        this.checkHowto(performance.now());
        break;
      case "retry":
        if (this.view.flow.kind === "result" && isFull(this.view.joints)) this.restart();
        break;
      case "heckle":
        this.showHeckle(message.stamp);
        break;
      case "throw":
        this.throwBall();
        break;
      case "tilt": {
        // 待っている関節に古い tilt が遅れて届いても、入力は 0 のまま
        if (this.absent.has(message.joint)) break;
        this.inputs[message.joint] = tiltToInput(message.angle);
        const now = performance.now();
        this.lastTiltAt.set(message.joint, now);
        this.ops.recordTilt(message.joint, message.seq, now);
        this.debug.tilts[message.joint] = { seq: message.seq, angle: message.angle };
        break;
      }
    }
  }

  private onRoom(joints: readonly Joint[], vacated?: Joint): void {
    this.waitingForHowtoRoom = false;
    const now = performance.now();
    for (const joint of joints) {
      this.left.delete(joint);
      if (!this.view.joints.includes(joint)) this.audio.play("join");
    }
    // 抜けたスマホの入力と角度を残さない。次に同じ関節に入ったスマホに、前の値を見せない。
    // 抜けた関節だけを戻す。もともとスマホのいない関節はキーボードが動かしているので、触らない
    for (const joint of this.view.joints) {
      if (joints.includes(joint)) continue;
      // 「抜ける」で空いた席（vacated）は予約されないので、すぐ空きにする。切れた席だけ予約の時間を数える
      if (joint !== vacated) this.left.set(joint, now);
      this.inputs[joint] = NEUTRAL_INPUTS[joint];
      this.lastTiltAt.delete(joint);
      delete this.debug.tilts[joint];
      this.ops.reset(joint);
    }
    this.syncAbsent(joints);
    this.update({
      joints,
      reserved: this.reservedSeconds(now),
      absent: this.absentSeconds(performance.now()),
    });
    const { flow } = this.view;
    // 「抜ける」で空いた席の準備OK は、次に入る人に渡さない
    if (flow.kind === "howto" && vacated !== undefined && flow.ready.includes(vacated)) {
      this.dispatch({ type: "howto", ready: flow.ready.filter((joint) => joint !== vacated) });
    }
    this.dispatch({ type: "room", joints });
    this.clearTeamName();
    this.checkActive();
  }

  /**
   * チーム名（入れた名前も、自動で付けた名前も）は、ロビーで全員が抜けたら外し、次のチームに次の番号を付ける。
   * 開いている「出場チーム」の欄も閉じる。1人の交代では結果からロビーに戻っても、同じ名前を使い続ける
   */
  private clearTeamName(): void {
    if (this.view.flow.kind !== "lobby" || this.view.joints.length > 0) return;
    this.teamNameEdit = undefined;
    const { teamNameInput, teamName, teamNameEditing } = this.view;
    if (teamNameInput !== "" || teamName !== undefined || teamNameEditing)
      this.update({ ...NO_TEAM_NAME });
  }

  /**
   * スクリーンが phase を受け取るのは、つないだときだけ。新しいルームは playing にならないので、
   * playing が届いたら、プレイ中に切れてつなぎ直したということ。プレイは続けず、ロビーに戻す（docs/api.md の「つなぎ直し」）
   */
  private onPhase(message: PhaseMessage): void {
    if (message.phase !== "playing") return;
    const flow = this.view.flow;
    // FINISH の間は、まだ result を送っていない。出し終えたら送る
    if (flow.kind === "finish") return;
    // 終わったときに切れていて、result を送れなかった。結果の画面は残し、送り直す
    if (flow.kind === "result") {
      this.send({ type: "phase", phase: "result", result: flow.result });
      return;
    }
    const wasLobby = this.view.flow.kind === "lobby";
    this.dispatch({ type: "toLobby" });
    // ロビーのままだと遷移の副作用が無いので、サーバーが持つ playing を直すために送る
    if (wasLobby) this.sendLobby();
  }

  // 操作。スペースで開始・やり直し、Enter でデバッグの開始、R でやり直し。画面のボタンも同じメソッドを呼ぶ
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    this.unlockAudio();
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey)
      return;
    const { flow, debug, solo } = this.view;
    const target = event.target instanceof HTMLElement ? event.target : null;
    // 入力欄（ロビーの「出場チーム」など）とメニューのキーは、開始・やり直しに使わない
    if (target?.closest("input, textarea, select, dialog, [role=dialog]")) return;
    // ボタンの Space / Enter はブラウザのクリックに任せ、開始・やり直しを二重に起こさない。
    if (target?.closest("button") && (event.code === "Space" || event.code === "Enter")) return;
    const rankingPeriod = RANKING_PERIODS.find(
      (_, index) => event.code === `Digit${index + 1}` || event.code === `Numpad${index + 1}`,
    );
    if (
      rankingPeriod &&
      (flow.kind === "lobby" || flow.kind === "result") &&
      (solo || screenGate(this.view) === undefined)
    ) {
      event.preventDefault();
      this.setRankingPeriod(rankingPeriod);
    } else if (event.code === "KeyD") {
      if (!solo) this.toggleOps();
    } else if (event.code === "KeyM") {
      this.toggleMute();
    } else if (event.code === "Space") {
      event.preventDefault();
      if (flow.kind === "lobby") this.start();
      else if (flow.kind === "howto") this.skipHowto();
      else this.restart();
    } else if (
      (flow.kind === "lobby" || flow.kind === "result") &&
      // 「はじめる」や待つ画面でロビーが隠れている間は、見えない札を変えない
      screenGate(this.view) === undefined &&
      Object.hasOwn(PROGRAM_KEYS, event.code)
    ) {
      event.preventDefault();
      // 結果の画面では、遊んでいる人はそのままでロビーに戻してから札を変える（続けて別の種目で遊ぶため）
      this.backToLobby();
      const [row, delta] = PROGRAM_KEYS[event.code];
      if (row === "course") this.setCourse(step(COURSES, courseOf(this.view.mode), delta));
      else this.setDifficulty(step(DIFFICULTIES, difficultyOf(this.view.mode), delta));
    } else if ((solo || debug.enabled) && event.code === "Enter" && flow.kind === "lobby") {
      if (solo) this.start();
      else this.startDebug();
    } else if ((solo || debug.enabled) && event.code === "KeyR") {
      this.restart();
    }
  };

  private readonly unlockAudio = (): void => {
    this.audio.unlock();
  };

  /** M キーと画面のボタンで、効果音・BGM をまとめて切り替える。 */
  toggleMute(): void {
    this.unlockAudio();
    const muted = !this.view.audio.muted;
    this.audio.setMuted(muted);
    this.update({ audio: { ...this.view.audio, muted } });
  }

  /** 音量（0〜1）を変える。消していたら音を戻す。ページを開いている間だけ保つ */
  setVolume(volume: number): void {
    this.unlockAudio();
    const level = clampVolume(volume);
    this.audio.setVolume(level);
    const { muted } = this.view.audio;
    if (muted && level > 0) this.audio.setMuted(false);
    this.update({ audio: { ...this.view.audio, volume: level, muted: muted && level === 0 } });
  }

  /** 音量のつまみを離したときに、参加の音を1回鳴らす。操作の中で呼ぶので、はじめる前でも鳴る */
  previewVolume(): void {
    this.unlockAudio();
    this.audio.play("join");
  }

  /** ひとりで遊ぶときか、4人そろっているときの開始 */
  start(): void {
    this.operate({
      type: "start",
      joints: this.view.solo ? [] : this.view.joints,
      debug: this.view.solo,
    });
  }

  hasDemo(mode: Mode): boolean {
    return this.demoRecords?.(mode) !== undefined;
  }

  /** 「AI と走る」の札を出すか。記録の無い種目（障害物・駅）では出さない */
  hasGhost(mode: Mode): boolean {
    return this.ghost !== undefined && this.hasDemo(mode);
  }

  /** ロビーの「AI と走る」の札を入り切りし、ブラウザに覚えておく */
  setSoloGhost(on: boolean): void {
    if (!this.ghost || this.view.flow.kind !== "lobby") return;
    writeSoloGhost(() => globalThis.localStorage, on);
    this.update({ soloGhost: on });
  }

  /** 次の走りの影。見本の間と、札を切っているときは無い */
  private ghostTrackFor(mode: Mode, demo: boolean): GhostTrack | undefined {
    // 物理（Rapier）を読み込んだあと、ゲームができてから作る。ロビーで作り終えていなければ、ここで残りを作る
    if (demo || !this.view.soloGhost || !this.game) return undefined;
    return this.ghost?.track(mode);
  }

  /**
   * ロビーで札を入れている間に、いまの種目の影の走りを少しずつ作る。
   * カウントダウンに入るときにまとめて作ると、遅いスマホでは0.3秒ほど止まるため
   */
  private prepareGhost(): void {
    const prepare = this.ghost?.prepare;
    const { flow, soloGhost, mode } = this.view;
    if (!prepare || this.ghostPrepareTimer !== undefined || this.disposed) return;
    if (!soloGhost || flow.kind !== "lobby" || !this.game || this.ghostPrepared.has(mode)) return;
    this.ghostPrepareTimer = setTimeout(() => {
      this.ghostPrepareTimer = undefined;
      const current = this.view.mode;
      if (this.view.flow.kind === "lobby" && prepare(current, GHOST_PREPARE_SLICE_MS)) {
        this.ghostPrepared.add(current);
      }
      this.prepareGhost();
    }, GHOST_PREPARE_INTERVAL_MS);
  }

  watchDemo(): void {
    const record = this.demoRecords?.(this.view.mode);
    if (!record) return;
    this.nextDemo = record;
    try {
      if (this.view.flow.kind === "lobby") this.start();
      else this.restart();
    } finally {
      this.nextDemo = undefined;
    }
  }

  private skipHowto(): void {
    if (this.waitingForHowtoRoom) return;
    this.operate({ type: "begin", joints: this.view.joints, delayMs: this.measuredDelays() });
  }

  private sendHowto(ready: readonly Joint[]): void {
    this.send({ type: "howto", ready: [...ready] });
  }

  private checkHowto(now: number): void {
    const { flow, joints, reserved, howtoRemainingSec } = this.view;
    if (flow.kind !== "howto" || this.howtoDeadline === undefined) return;
    if (joints.length === 0 && Object.keys(reserved).length === 0) {
      this.dispatch({ type: "toLobby" });
      return;
    }
    const remainingSec = Math.max(0, Math.ceil((this.howtoDeadline - now) / 1000));
    if (remainingSec !== howtoRemainingSec) this.update({ howtoRemainingSec: remainingSec });
    if (
      isFull(joints) &&
      (remainingSec === 0 || JOINTS.every((joint) => flow.ready.includes(joint)))
    ) {
      this.skipHowto();
    }
  }

  /** いるスマホだけで始める。いない関節は、キーボードか画面のつまみで動かす */
  startDebug(): void {
    this.operate({
      type: "start",
      joints: this.view.joints,
      debug: true,
      delayMs: this.measuredDelays(),
    });
  }

  /** 結果の画面から、参加している人とチーム名はそのままでロビーに戻す。種目や難しさを変えて続けて遊ぶため */
  backToLobby(): void {
    if (this.view.flow.kind !== "result") return;
    this.dispatch({ type: "toLobby" });
  }

  /** 同じ担当でもう一度。結果の画面からも、動けなくなったプレイ中・カウントダウン中からも */
  restart(): void {
    this.operate({ type: "restart", delayMs: this.measuredDelays() });
  }

  /** 関節ごとの、いま分かっている片道の遅延（整数のミリ秒）。中央値、無ければ直近の値。計測できていない関節は含めない */
  private measuredDelays(): Partial<Record<Joint, number>> {
    const delayMs: Partial<Record<Joint, number>> = {};
    for (const joint of JOINTS) {
      const latency = this.debug.latency[joint];
      const delay = latency?.median ?? latency?.latest;
      if (delay != null) delayMs[joint] = Math.round(delay);
    }
    return delayMs;
  }

  /** お手本の自動操作を入れる・切る。スマホのいない関節だけが動く */
  setAutoplay(autoplay: boolean): void {
    this.update({ debug: { ...this.view.debug, autoplay } });
  }

  /** 画面のつまみで、スマホのいない関節を動かす。スマホのいる関節は受け付けない */
  setInput(joint: Joint, value: number): void {
    if (!this.isDebugControlled(joint)) return;
    this.inputs[joint] = Math.min(1, Math.max(0, value));
  }

  /** つまみをつかんだ・離した。つかんでいる間は、お手本が値を上書きしない */
  grab(joint: Joint, grabbed: boolean): void {
    if (grabbed) {
      this.grabbed.add(joint);
      // キーボードが離したキーで戻している途中でも、すぐに手を放させる。
      // 次のフレームまでに離されると、キーボードはつかんだことに気づかず、つまみの値を戻してしまう
      this.keyboard?.release(joint);
    } else {
      this.grabbed.delete(joint);
    }
  }

  /** ひとりで遊ぶときの画面のボタン。押している間は、その関節のキーを押したのと同じに動く */
  pressKey(joint: Joint, pressed: boolean): void {
    if (this.view.soloDemo) return;
    this.keyboard?.setButton(KEYBOARD_KEYS[joint].code, pressed);
  }

  /** 画面のボタンがその関節のキーを押しているか。結果に移るときなどに、ボタンの側の知らないうちに離されている */
  isKeyPressed(joint: Joint): boolean {
    return this.keyboard?.buttonPressed(KEYBOARD_KEYS[joint].code) ?? false;
  }

  /** キーボードか画面のボタンで、その関節のキーを押しているか */
  isKeyHeld(joint: Joint): boolean {
    return this.keyboard?.pressed(KEYBOARD_KEYS[joint].code) ?? false;
  }

  /** ボタンの見た目。見本の間は、記録の入力が離した値と押した値の真ん中を超えたら引いた形にする */
  isJointPulled(joint: Joint): boolean {
    if (!this.view.soloDemo) return this.isKeyHeld(joint);
    const kind = joint.endsWith("Hip") ? "hip" : "knee";
    return this.inputs[joint] > (RELEASED_INPUT[kind] + PRESSED_INPUT[kind]) / 2;
  }

  /** 画面のボタンで押しているキーを全部離す。画面が隠れたときに呼ぶ */
  releaseKeys(): void {
    this.keyboard?.releaseButtons();
  }

  /** 画面のつまみが毎フレーム読む、関節の今の入力 */
  readInput(joint: Joint): number {
    return this.inputs[joint];
  }

  /** 画面のつまみが毎フレーム読む、お手本の今の値 */
  readDemo(joint: Joint): number {
    return this.demo[joint];
  }

  /** つまみで動かせる関節か。スマホがいる関節は動かせない */
  private isDebugControlled(joint: Joint): boolean {
    const { flow } = this.view;
    return flow.kind !== "lobby" && flow.kind !== "howto" && !flow.players.includes(joint);
  }

  /** キーボードで動かしてよい関節か（keyboardDrives）。つまみでつかんでいる関節は、つまみに任せる */
  private readonly isKeyboardControlled = (joint: Joint): boolean =>
    keyboardDrives(this.view, joint) && !this.grabbed.has(joint);

  // デバッグのお手本の値を計算する
  private readonly onFrame = (now: number): void => {
    this.frame = requestAnimationFrame(this.onFrame);
    const { flow, debug, solo } = this.view;
    if (solo) return;
    const playing = flow.kind === "playing";
    this.demo = demoGait(playing ? Math.max(0, now - this.playStartedAt) / 1000 : 0);
    if (!playing || !debug.autoplay) return;
    for (const joint of JOINTS) {
      if (!flow.players.includes(joint) && !this.grabbed.has(joint)) {
        this.inputs[joint] = this.demo[joint];
      }
    }
  };

  private operate(event: FlowEvent): void {
    // ルームは「はじめる」の前に作るので、キーだけでなく、スマホからの開始もここで止める
    if (this.mock || this.game === undefined || !this.view.started || !canOperate(this.view))
      return;
    if (event.type === "start" && this.view.flow.kind === "lobby") {
      // 欄を開いたまま始めたら、打った名前で確定してから検証する
      this.endTeamNameEdit("commit");
      // 開始の操作がどこから届いても、不正な名前では始めない。
      // 空の欄は検証し直さない（交代のあとも使い続けている、自動で付けた名前を消さない）
      if (!isBlankTeamName(this.view.teamNameInput)) {
        this.setTeamName(this.view.teamNameInput);
        if (this.view.teamNameError !== undefined) return;
      }
    }
    this.dispatch(event);
  }

  /** 保存した番号を読み直す。ほかのタブで進んだ番号に合わせる */
  private readAutoTeamNumber(): number {
    if (this.autoTeamStorageAvailable) {
      try {
        const stored = Number(localStorage.getItem(AUTO_TEAM_NUMBER_KEY));
        if (Number.isInteger(stored) && stored >= 0 && stored <= AUTO_TEAM_NUMBER_MAX) {
          this.autoTeamNumber = stored;
        }
      } catch {
        this.autoTeamStorageAvailable = false;
      }
    }
    return this.autoTeamNumber;
  }

  /**
   * いまのチームに付ける名前。入れた名前か、前の走りで付けた名前。どちらも無ければ、開始したときに付く自動の名前を、
   * 番号を使わずに返す（ロビーの「出場チーム」に出す）
   */
  displayTeamName(): string {
    return (
      this.view.teamName ??
      formatAutoTeamName((this.readAutoTeamNumber() % AUTO_TEAM_NUMBER_MAX) + 1)
    );
  }

  private takeAutoTeamNumber(): number {
    this.autoTeamNumber = (this.readAutoTeamNumber() % AUTO_TEAM_NUMBER_MAX) + 1;
    if (this.autoTeamStorageAvailable) {
      try {
        localStorage.setItem(AUTO_TEAM_NUMBER_KEY, String(this.autoTeamNumber));
      } catch {
        this.autoTeamStorageAvailable = false;
      }
    }
    return this.autoTeamNumber;
  }

  /**
   * 野次のスタンプを、画面の中心のまわりのランダムな位置に出し、HECKLE_SHOW_MS で消す。
   * 出すのはプレイ中だけ。HECKLE_MAX_SHOWN を超えたら、古いものから消す
   */
  private showHeckle(stamp: HeckleStamp): void {
    if (this.view.flow.kind !== "playing") return;
    const id = this.nextHeckleId++;
    const heckle: ShownHeckle = {
      id,
      stamp,
      x: 0.2 + Math.random() * 0.6,
      y: 0.2 + Math.random() * 0.5,
      tilt: Math.random() * 16 - 8,
    };
    const shown = [...this.view.heckles, heckle];
    for (const old of shown.splice(0, Math.max(0, shown.length - HECKLE_MAX_SHOWN))) {
      clearTimeout(this.heckleTimers.get(old.id));
      this.heckleTimers.delete(old.id);
    }
    this.heckleTimers.set(
      id,
      setTimeout(() => {
        this.heckleTimers.delete(id);
        this.update({ heckles: this.view.heckles.filter((h) => h.id !== id) });
      }, HECKLE_SHOW_MS),
    );
    this.update({ heckles: shown });
  }

  /** 画面に出している野次を全部消す */
  private clearHeckles(): void {
    for (const timer of this.heckleTimers.values()) clearTimeout(timer);
    this.heckleTimers.clear();
    if (this.view.heckles.length > 0) this.update({ heckles: [] });
  }

  private dispatch(event: FlowEvent): void {
    const prev = this.view.flow;
    const next = reduce(prev, event);
    if (next === prev) return;
    const startLabel =
      prev.kind === "countdown" && next.kind === "playing"
        ? COUNTDOWNS[prev.countdownKind].startLabel
        : undefined;
    if (prev.kind === "howto" && next.kind !== "howto") this.howtoDeadline = undefined;
    const howtoRemainingSec =
      next.kind === "howto"
        ? event.type === "start"
          ? HOWTO_AUTO_ADVANCE_MS / 1000
          : this.view.howtoRemainingSec
        : undefined;
    // 人数不足などでロビーを出なかったときは、チーム番号を使わない。
    // デバッグ開始は名前を付けず、ランキングに載せない（試しの走りで番号を進めない）
    const autoTeam =
      event.type === "start" &&
      !event.debug &&
      prev.kind === "lobby" &&
      this.view.teamName === undefined
        ? { teamName: formatAutoTeamName(this.takeAutoTeamNumber()), teamNameInput: "" }
        : {};
    const resetSoloRanking =
      this.view.solo &&
      ((next.kind === "countdown" && (prev.kind !== "countdown" || event.type === "restart")) ||
        next.kind === "lobby" ||
        (next.kind === "result" && next.result.outcome !== "goal"));
    if (resetSoloRanking) this.cancelSoloRanking();
    const speech =
      next.kind === "countdown" || next.kind === "lobby" ? undefined : this.view.speech;
    const clearSoloRecord =
      this.view.solo && prev.kind === "result" ? { soloRecord: undefined } : {};
    this.update({
      flow: next,
      startLabel,
      howtoRemainingSec,
      speech,
      ...clearSoloRecord,
      ...(resetSoloRanking
        ? { ranking: { status: "idle" as const }, soloRankingRejected: undefined }
        : {}),
      ...autoTeam,
    });
    // 野次はプレイ中だけ出す。ゴールや転倒の瞬間は見せたいので、プレイ中でなくなったら消す
    if (next.kind !== "playing") this.clearHeckles();
    this.runEffects(next, event);
    this.syncAbsent();
    this.checkSeatTimers(performance.now());
  }

  /**
   * room に合わせて、つなぎ直しの待ちを増やす・減らす。待つのはカウントダウンとプレイ中だけで、
   * それ以外では待ちを持たない
   */
  private syncAbsent(joints = this.view.joints): void {
    const { flow } = this.view;
    if (flow.kind !== "countdown" && flow.kind !== "playing") {
      this.clearAbsent();
      return;
    }
    for (const joint of flow.players) {
      const waiting = this.absent.get(joint);
      if (joints.includes(joint)) {
        // 戻った。次の tilt から入力が効く
        if (waiting) clearTimeout(waiting.timer);
        this.absent.delete(joint);
      } else if (!waiting) {
        this.inputs[joint] = ABSENT_INPUT;
        this.lastTiltAt.delete(joint);
        this.absent.set(joint, {
          since: performance.now(),
          timer: setTimeout(() => this.giveUp(), RECONNECT_WAIT_MS),
        });
      }
    }
  }

  private clearAbsent(): void {
    for (const { timer } of this.absent.values()) clearTimeout(timer);
    this.absent.clear();
  }

  private absentSeconds(now: number): ScreenView["absent"] {
    const next: Partial<Record<Joint, number>> = {};
    for (const [joint, { since }] of this.absent) {
      next[joint] = Math.max(0, Math.ceil((since + RECONNECT_WAIT_MS - now) / 1000));
    }
    const prev = this.view.absent;
    return JOINTS.every((joint) => prev[joint] === next[joint]) ? prev : next;
  }

  private reservedSeconds(now: number): ScreenView["reserved"] {
    const next: Partial<Record<Joint, number>> = {};
    for (const [joint, since] of this.left) {
      const seconds = Math.ceil((since + RECONNECT_WAIT_MS - now) / 1000);
      if (seconds > 0) next[joint] = seconds;
      else this.left.delete(joint);
    }
    const prev = this.view.reserved;
    return JOINTS.every((joint) => prev[joint] === next[joint]) ? prev : next;
  }

  private checkSeatTimers(now: number): void {
    const absent = this.absentSeconds(now);
    const reserved = this.reservedSeconds(now);
    if (absent !== this.view.absent || reserved !== this.view.reserved) {
      this.update({ absent, reserved });
    }
  }

  /** 待ちきれなかった。ゲームを今の場所で止め、距離だけの結果を出す */
  private giveUp(): void {
    if (this.view.flow.kind !== "playing" || this.game === undefined) return;
    const distanceM = this.game.stop({ showResult: true });
    this.audio.play("disconnected");
    this.dispatch({ type: "ended", result: { outcome: "disconnected", distanceM } });
  }

  /** 遷移に合わせた副作用 */
  private runEffects(next: Flow, event: FlowEvent): void {
    this.audio.setPlaying(next.kind === "playing");
    switch (next.kind) {
      case "howto":
        if (event.type === "start") {
          this.howtoDeadline = performance.now() + HOWTO_AUTO_ADVANCE_MS;
          this.waitingForHowtoRoom = false;
        }
        // サーバーから届いた howto も送り返す。行き違いで、サーバーがスクリーンと違う一覧を持ったままにならないように
        if (event.type === "start" || event.type === "ready" || event.type === "howto")
          this.sendHowto(next.ready);
        break;
      case "countdown":
        // 最初の表示の前（遅いスマホに届くのを待つあいだ）は鳴らさない
        if (next.step.label !== "") {
          const last = COUNTDOWNS[next.countdownKind].steps.at(-1);
          this.audio.play(next.step.label === last?.label ? "countdownLast" : "countdown");
        }
        if (event.type === "start" || event.type === "restart" || event.type === "begin") {
          // 始めに phase を送り、スマホの画面を切り替えて、途中参加を断る
          // 前の走りのキーボードの入力を持ち越さない。スマホの関節は、次の tilt で上書きされる
          clearTimeout(this.countdownTimer);
          clearTimeout(this.supportCutTimer);
          clearTimeout(this.departureBellTimer);
          // 待ちは数え直す。いま抜けている関節は、syncAbsent が改めて待ち始める
          this.clearAbsent();
          Object.assign(this.inputs, NEUTRAL_INPUTS);
          // 前の走りで離したキーの戻りも持ち越さない。押したままのキーは、次のフレームからまた効く
          this.keyboard?.reset();
          const record = this.nextDemo;
          if (this.view.solo) {
            // やり直す前から押していた画面のボタンは、次の走りに持ち越さない。押し直すとまた効く
            this.keyboard?.releaseButtons();
            this.update({ soloDemo: record && { timeMs: record.timeMs, exhausted: false } });
          }
          const ghostTrack = this.view.solo
            ? this.ghostTrackFor(this.view.mode, record !== undefined)
            : undefined;
          if (this.view.solo) this.update({ soloGhostRun: ghostTrack && {} });
          if (record) this.game?.reset(this.view.mode, new RecordPlayback(record));
          else if (ghostTrack) this.game?.reset(this.view.mode, undefined, ghostTrack);
          else this.game?.reset(this.view.mode);
          const kind = next.countdownKind;
          const { durationMs } = COUNTDOWNS[kind];
          const delayMs = event.delayMs ?? {};
          // いちばん遅いスマホに phase が届くまで、最初の表示を待つ。スマホは遅延を引くので、同じ時に出る
          const leadMs = countdownLeadMs(delayMs);
          this.countdownStartedAt = performance.now() + leadMs;
          this.send({
            type: "phase",
            phase: "playing",
            mode: this.view.mode,
            input: this.view.input,
            balls: this.view.balls,
            countdown: { kind, durationMs, remainingMs: leadMs + durationMs, delayMs },
          });
          this.scheduleCountdown();
          // 切るのはゲームが決める（もっとふにゃふにゃのカウントダウンだけ）。どのモードでも予約する
          this.supportCutTimer = setTimeout(
            () => this.game?.cutSupport(),
            Math.max(0, leadMs + durationMs - SUPPORT.cut.beforeStartMs),
          );
        }
        break;
      case "playing":
        this.audio.play("start");
        this.playStartedAt = performance.now();
        this.countdownTimer = setTimeout(
          () => this.update({ startLabel: undefined }),
          GO_DISPLAY_MS,
        );
        this.game?.start();
        if (this.view.solo) this.startSoloRanking();
        break;
      case "finish":
        if (this.view.solo) void this.finishSoloRanking(next);
        // ゴールの音は FINISH と一緒に鳴らす
        clearTimeout(this.countdownTimer);
        this.audio.play(this.view.mode === "station" ? "stationGoal" : "goal");
        this.countdownTimer = setTimeout(() => {
          this.game?.stop({ showResult: true });
          this.dispatch({ type: "finished" });
        }, FINISH_MS);
        break;
      case "result":
        if (this.view.solo) {
          clearTimeout(this.countdownTimer);
          // 結果の画面ではボタンが消え、押したまま消えると離したことが届かない
          this.keyboard?.releaseButtons();
          this.update({ soloRecord: this.recordSoloRun(next.result) });
          break;
        }
        void this.loadRanking(next);
        clearTimeout(this.countdownTimer);
        this.send({ type: "phase", phase: "result", result: next.result });
        break;
      case "lobby":
        clearTimeout(this.countdownTimer);
        this.clearTeamName();
        // ロビーではつまみが消え、つかんだまま消えると離したことが届かない。次のプレイに持ち越さない
        this.grabbed.clear();
        // 待ちが残ると、checkActive がその関節の入力を 0 に戻し、吊った脚が後ろに振れたままになる
        this.clearAbsent();
        for (const joint of JOINTS) {
          if (!this.view.joints.includes(joint)) this.inputs[joint] = NEUTRAL_INPUTS[joint];
        }
        this.keyboard?.reset();
        this.game?.practice(this.view.mode);
        if (this.view.solo) {
          this.update({ soloDemo: undefined, soloGhostRun: undefined });
        } else {
          this.inputUnsent = !this.sendLobby();
        }
        break;
    }
  }

  setSoloName(input: string): void {
    if (!this.view.solo || this.view.flow.kind !== "lobby") return;
    const name = input.trim() === "" ? undefined : v.safeParse(TeamName, input);
    const soloName = name?.success ? name.output : undefined;
    this.update({
      soloNameInput: input,
      soloName,
      soloNameError: name?.issues && soloNameMessage(name.issues[0].message),
    });
    if (!name || name.success) writeSoloName(() => globalThis.localStorage, soloName);
  }

  private cancelSoloRanking(): void {
    this.soloRankingAbort?.abort();
    this.soloRankingAbort = undefined;
    this.soloPlayId = undefined;
  }

  private startSoloRanking(): void {
    const { mode, soloName, soloDemo, soloGhostRun } = this.view;
    if (!soloName || soloDemo || soloGhostRun) return;
    const controller = new AbortController();
    this.soloRankingAbort = controller;
    this.soloPlayId = startSoloPlay(mode, controller.signal);
  }

  private async finishSoloRanking(flow: Extract<Flow, { kind: "finish" }>): Promise<void> {
    const { soloDemo, soloGhostRun, mode, soloName } = this.view;
    if (soloDemo || flow.result.outcome !== "goal") return;
    const controller = this.soloRankingAbort ?? new AbortController();
    this.soloRankingAbort = controller;
    const { signal } = controller;
    this.update({ ranking: { status: "loading" } });
    const { timeMs } = flow.result;
    const current = () =>
      !signal.aborted &&
      (this.view.flow === flow ||
        (this.view.flow.kind === "result" && this.view.flow.result === flow.result));
    const loadBoards = () =>
      loadRankingBoards(async (period) => {
        const { rankings } = await fetchSoloRankings(mode, period, undefined, signal);
        return { rankings };
      });
    try {
      if (!soloName || soloGhostRun) {
        const boards = await loadBoards();
        if (current()) this.update({ ranking: { status: "ready", boards } });
        return;
      }
      const inputs = this.game?.inputLog();
      const playId = await this.soloPlayId;
      if (!current()) return;
      if (playId && inputs) {
        // 保存の返事を待つあいだにやり直しても、送った記録は取り消さない。保存できたら、自分の記録として覚える
        const saved = await finishSoloPlay(playId, { name: soloName, timeMs, inputs });
        if (saved.status === "saved") {
          writeSoloEntry(() => globalThis.localStorage, mode, saved.entry);
          if (current()) {
            this.update({
              ranking: { status: "ready", boards: saved.boards },
            });
          }
          return;
        }
        if (!current()) return;
        if (saved.status === "error") throw new Error("ゴールを保存できませんでした");
      }
      // 断られた走りと、ID か入力の記録が無い走り（記録が長すぎるときなど）は、載らなかったことと上位を出す
      const boards = await loadBoards();
      if (current())
        this.update({ ranking: { status: "ready", boards }, soloRankingRejected: true });
      return;
    } catch {
      // 結果の画面には、通信に失敗したことだけを出す
    }
    if (current()) this.update({ ranking: { status: "failed" } });
  }

  private recordSoloRun(
    result: Extract<Flow, { kind: "result" }>["result"],
  ): NonNullable<ScreenView["soloRecord"]> {
    const storage = () => globalThis.localStorage;
    const { soloDemo } = this.view;
    if (soloDemo) {
      if (result.outcome !== "goal" || result.timeMs !== soloDemo.timeMs) {
        console.error("見本が記録どおりに走れませんでした", {
          mode: this.view.mode,
          timeMs: soloDemo.timeMs,
          result,
        });
      }
      return { ...readSoloBest(storage, this.view.mode), isNew: false, demo: true };
    }
    // AI と走った走りは、自己ベストに残さない
    if (this.view.soloGhostRun) {
      return { ...readSoloBest(storage, this.view.mode), isNew: false, demo: false, ghost: true };
    }
    return { ...recordSoloResult(storage, this.view.mode, result), demo: false };
  }

  private async loadRanking(next: Extract<Flow, { kind: "result" }>): Promise<void> {
    const { mode, input, teamName } = this.view;
    this.update({ ranking: { status: "loading" } });
    clearTimeout(this.pendingRanking?.timer);
    this.pendingRanking = undefined;
    if (next.result.outcome === "goal" && teamName) {
      // ゴールの保存はルームの RPC を1回と数える
      this.usage.record("http", Date.now());
      const timer = setTimeout(() => {
        // つなぎ直して返事が届いたら、同じ結果の画面で使えるように待っている flow は残す
        if (this.view.flow === next) this.update({ ranking: { status: "failed" } });
      }, RANKING_TIMEOUT_MS);
      this.pendingRanking = { flow: next, timeMs: next.result.timeMs, timer };
      return;
    }
    try {
      const boards = await loadRankingBoards(async (period) => {
        this.usage.record("http", Date.now());
        return { rankings: await fetchRankings(mode, input, period) };
      });
      if (this.view.flow === next) this.update({ ranking: { status: "ready", boards } });
    } catch {
      if (this.view.flow === next) this.update({ ranking: { status: "failed" } });
    }
  }

  private scheduleCountdown(): void {
    const { flow } = this.view;
    if (flow.kind !== "countdown") return;
    const untilMs = flow.step.untilMs ?? COUNTDOWNS[flow.countdownKind].durationMs;
    // タイマーが遅れても、次の表示は最初の表示の時刻から数える
    const delay = Math.ceil(this.countdownStartedAt + untilMs - performance.now());
    this.countdownTimer = setTimeout(
      () => {
        this.dispatch({ type: "tick", elapsedMs: performance.now() - this.countdownStartedAt });
        this.scheduleCountdown();
      },
      Math.max(0, delay),
    );
  }

  // 入力の状態。変わったとき、または1秒に1回、status を送る
  private readonly checkActive = (): void => {
    const now = performance.now();
    // 待っている関節は、キーボードで動かされても 0 に戻す
    for (const joint of this.absent.keys()) this.inputs[joint] = ABSENT_INPUT;
    this.checkSeatTimers(now);
    this.checkHowto(now);
    const active = JOINTS.filter(
      (joint) =>
        this.view.joints.includes(joint) &&
        now - (this.lastTiltAt.get(joint) ?? -Infinity) <= ACTIVE_WINDOW_MS,
    );
    if (active.join() !== this.view.active.join()) this.update({ active });
    // 結果の画面では、スマホが入力の色を出さないので送らない
    if (this.view.flow.kind === "result") return;
    const key = active.join();
    if (key === this.lastStatus.key && now - this.lastStatus.at < STATUS_INTERVAL_MS) return;
    // 送れなかったら、記録せずに次の確認でもう一度送る
    if (this.send({ type: "status", active })) this.lastStatus = { key, at: now };
  };

  private send(message: ScreenSent): boolean {
    const sent = this.connection?.send(message) ?? false;
    // スマホは phase を受け取ると入力の色を消す。1秒待たせず、すぐに status を送り直す
    if (sent && message.type === "phase") {
      this.lastStatus = { key: "", at: -Infinity };
      this.checkActive();
    }
    return sent;
  }

  private updateRoom(patch: Partial<Extract<RoomState, { status: "ready" }>>): void {
    if (this.view.room.status !== "ready") return;
    this.update({ room: { ...this.view.room, ...patch } });
  }

  private update(patch: Partial<ScreenView>): void {
    if (patch.joints && patch.joints.length !== this.view.joints.length)
      this.usage.setPhones(patch.joints.length, Date.now());
    this.view = { ...this.view, ...patch };
    if (this.ghost) this.prepareGhost();
    const { teamName } = this.view;
    if (
      this.connection !== undefined &&
      // 打っている途中の名前は送らない。欄を閉じたときに送る
      !this.view.teamNameEditing &&
      this.lastSentTeamName !== teamName &&
      this.send(
        teamName === undefined ? { type: "team-name" } : { type: "team-name", name: teamName },
      )
    ) {
      this.lastSentTeamName = teamName;
    }
    if (this.game) {
      const seats = seatsOf(this.view);
      const previous = this.seats;
      if (!previous || !JOINTS.every((joint) => sameSeat(previous[joint], seats[joint]))) {
        this.seats = seats;
        this.game.setSeats(seats);
      }
    }
    for (const listener of this.listeners) listener();
  }
}
