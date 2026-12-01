// ゲームの組み立て。物理（Sim）を固定の刻みで進め、描画（View）に渡し、終わりを 1 回だけ知らせる
import type { Joint, Mode } from "../../shared/messages.ts";
import { STATION_SPEECH_LINES } from "../../shared/speech-lines.ts";
import type { GhostTrack } from "./ai/ghost.ts";
import { PlaybackClock } from "./ai/playback.ts";
import type { Expression } from "./art.ts";
import { STEP_S, type PartName, type Pose } from "./body.ts";
import type { Scene } from "./camera.ts";
import { randomThrow } from "./ball.ts";
import { courseFor, type HurdlePose } from "./course.ts";
import { InputLogRecorder } from "./input-log.ts";
import { UncleExpression } from "./expression.ts";
import { modeSimOptions, type ModeSimOptions } from "./modes.ts";
import { Moments } from "./moments.ts";
import { Sim, initPhysics, type SimReadout } from "./sim.ts";
import { SPEECH, SpeechPicker, speechTrigger } from "./speech.ts";
import { stageOf, type Stage } from "./stage.ts";
import { hasSupport, type SupportState } from "./support.ts";
import type { Game, GameOptions, GameResult, Seats } from "./types.ts";
import { UNCLE_ART } from "./uncle-art/uncle-art.ts";
import { createView } from "./view.ts";

/** タブが裏に回ったあとなど、大きな間隔は物理に渡さない（1 フレームで進めすぎない） */
const MAX_FRAME_S = 0.1;

/**
 * モードの Sim の設定。障害物モードと駅のモードは、理論値の記録（docs/ml.md の「モードの一覧」）がまだ無いので、
 * モードの一覧（modes.ts）に載せず、ノーマルの物理にコースだけを足す
 */
function gameSimOptions(mode: Mode): ModeSimOptions {
  return mode === "normal" || mode === "hard" ? modeSimOptions(mode) : { course: courseFor(mode) };
}

declare global {
  interface Window {
    /** 自動の確認用。開発のときだけ、毎フレーム更新する */
    __funyaojiGame?: {
      distanceM: number;
      elapsedMs: number;
      ended: boolean;
      speech?: string;
      moment?: string;
      sfx?: string;
      scene: Scene;
      stage: Stage;
      /** ロビーの練習で吊っているか */
      practice: boolean;
      /** いまの走りか練習のモード */
      mode: Mode;
      /** 障害物モードのハードルの位置と傾き。無いコースでは空 */
      hurdles: HurdlePose[];
      support: SupportState;
      torso: Pose;
      /** 関節の角度（rad） */
      joints: Record<Joint, number>;
    };
  }
}

/** 読み込みの段階の数：物理（Rapier）、おじさんの画像、PixiJS の用意、フォント */
const LOAD_STEPS = 4;

export async function createGame({
  container,
  inputs,
  onEnd,
  onPlaybackExhausted,
  onGhostGoal,
  onImpact,
  onHurdleDown,
  art,
  ghostArt,
  bubbleStyle,
  stringStyle,
  slowmoStyle,
  sfxStyle,
  onProgress,
  hideHud,
  framing,
}: GameOptions): Promise<Game> {
  let loaded = 0;
  const step = () => onProgress?.(++loaded / LOAD_STEPS);
  await initPhysics();
  step();
  const view = await createView(container, art ?? UNCLE_ART, {
    bubbleStyle,
    stringStyle,
    sfxStyle,
    hideHud,
    framing,
    ghostArt,
    onStep: step,
  });
  const picker = new SpeechPicker();
  const stationPicker = new SpeechPicker(Math.random, STATION_SPEECH_LINES);
  let sim = new Sim();
  let clock: PlaybackClock | undefined;
  let inputLog: InputLogRecorder | undefined;
  let reportedPlaybackExhaustion = false;
  // AI の影。step は、自分の物理と同じ数だけ進めた刻み。自分の走りが終わったあとは、同じ速さの時間で進める
  let ghost:
    | { track: GhostTrack; step: number; pending: number; goalReported: boolean }
    | undefined;
  // 描画に渡す影の姿勢。毎フレーム書き直して使い回す
  const ghostFrame = { poses: {} as Record<PartName, Pose>, distanceM: 0 };
  let practicing = false;
  // いまの走りか練習のモード。reset と practice で物理演算（Sim）に渡す
  let mode: Mode = "normal";
  let reported = false;
  // いまの走りの終わり方。終わったフレームに決め、瞬間の演出のあとで onEnd に渡す
  let ending: { result: GameResult; speech: string | undefined; spoken: boolean } | undefined;
  let stopped = false;
  let destroyed = false;
  let expression: Expression = "normal";
  let uncleExpression = new UncleExpression();
  let scene: Scene = "lobby";
  let moments = new Moments(slowmoStyle);
  let running = false;
  let readout: SimReadout | undefined;
  let lastFrameMs: number | undefined;
  const frames: {
    at: number;
    intervalMs: number | undefined;
    callbackMs: number;
    advanceMs: number;
    steps: number;
  }[] = [];
  const trimFrames = (now: number) => {
    while (frames.length && frames[0].at <= now - 1_000) frames.shift();
  };
  let wasHitstop = false;
  let pendingSeats: Seats | undefined;
  // 倒れたと知らせたハードルの数。走りを立て直すたびに 0 に戻す
  let hurdlesDown = 0;
  let hud: ReturnType<Game["hud"]> = { distanceM: 0, elapsedMs: 0 };

  function setScene(next: Scene, nowMs = performance.now()): void {
    scene = next;
    // 切らずにカウントダウンを出たとき（結果のモック、ルームを閉じたとき）は、支え糸を上へ引き上げる
    if (scene !== "countdown" && view.support === "attached") view.setSupport("none");
    if (scene === "result") moments.showResult(nowMs);
    view.setScene(scene, moments.visualTime(nowMs));
    // 自動の確認が、次のフレームを待たずに読めるように
    if (import.meta.env.DEV && window.__funyaojiGame) window.__funyaojiGame.scene = scene;
  }

  function setExpression(next: Expression): void {
    if (expression === next) return;
    expression = next;
    view.setExpression(expression);
  }

  function resetExpression(): void {
    uncleExpression = new UncleExpression({ alwaysStrain: mode === "hard" });
    setExpression(mode === "hard" ? "strain" : "normal");
  }

  function resumeSeats(): void {
    if (!pendingSeats) return;
    view.setSeats(pendingSeats);
    pendingSeats = undefined;
  }

  function resetMoments(): void {
    moments = new Moments(slowmoStyle);
    ending = undefined;
    running = false;
    readout = undefined;
    wasHitstop = false;
    resumeSeats();
    view.resetMoments();
    view.say(undefined);
  }

  view.onFrame((dtSec) => {
    const nowMs = performance.now();
    const intervalMs = lastFrameMs === undefined ? undefined : nowMs - lastFrameMs;
    const realDtSec = intervalMs === undefined ? dtSec : intervalMs / 1000;
    lastFrameMs = nowMs;
    const rate = running ? moments.rate(nowMs, (readout ??= sim.readout()).parts.torso) : 1;
    let steps = 0;
    let advanceMs = 0;
    if (!stopped) {
      const advanceStartedAt = performance.now();
      steps = clock
        ? clock.advance(sim, inputs, Math.min(dtSec, MAX_FRAME_S) * rate)
        : sim.advance(inputs, Math.min(dtSec, MAX_FRAME_S) * rate);
      advanceMs = performance.now() - advanceStartedAt;
      inputLog?.record(steps, inputs);
    }
    const state = sim.state();
    // 影は、自分の物理が進んだ刻みの数だけ進める（スローも、タブを戻したときの上限も、自分と同じにかかる）
    if (ghost && !stopped) ghost.step += steps;
    if (clock?.exhausted && state.status === "running" && !stopped && !reportedPlaybackExhaustion) {
      reportedPlaybackExhaustion = true;
      onPlaybackExhausted?.();
    }
    const down = state.hurdles?.filter((h) => h.knocked).length ?? 0;
    // 同じフレームに2本倒れても、1本につき1回知らせる
    for (; hurdlesDown < down; hurdlesDown++) if (!stopped) onHurdleDown?.();
    if (!stopped) {
      setExpression(uncleExpression.update(inputs, nowMs, state.result?.outcome));
    }
    if (running && state.result) {
      running = false;
      // 座り込みは物理では転倒と同じに終わる。結果の種類とセリフは、終わったフレームに決める
      const trigger = speechTrigger(state.result, sim.readout().sittingMs);
      const result: GameResult =
        state.result.outcome === "goal"
          ? state.result
          : { outcome: trigger === "sat" ? "sat" : "fell", distanceM: state.result.distanceM };
      ending = {
        // 後ろに倒れても、記録と画面の距離は 0 m より下にしない（docs/game.md の「距離」）
        result: { ...result, distanceM: Math.max(0, result.distanceM) },
        speech:
          mode === "station"
            ? stationPicker.next(trigger)
            : SPEECH.showOn[trigger]
              ? picker.next(trigger)
              : undefined,
        spoken: false,
      };
      moments.finish(result.outcome, nowMs);
      if (result.outcome !== "goal") onImpact?.(result.outcome);
    }
    readout = running || import.meta.env.DEV ? sim.readout() : undefined;
    const moment = moments.frame(nowMs, realDtSec, readout?.sittingMs ?? 0, running);
    if (ending && !ending.spoken && (moment.goal || moment.impact?.speech)) {
      ending.spoken = true;
      if (ending.speech !== undefined) view.say(ending.speech, moment.nowMs);
    }
    if (ghost && !stopped) {
      if (steps === 0 && state.status === "ended" && !moment.hitstop) {
        // 自分が終わったあと（FINISH・転倒の演出の間）も走らせる。転倒の止まる演出の間は、影も止める
        ghost.pending += Math.min(dtSec, MAX_FRAME_S) * rate;
        const more = Math.floor(ghost.pending / STEP_S);
        ghost.step += more;
        ghost.pending -= more * STEP_S;
      }
      const { goalStep, goalTimeMs } = ghost.track;
      if (!ghost.goalReported && goalStep !== undefined && ghost.step >= goalStep) {
        ghost.goalReported = true;
        onGhostGoal?.(goalTimeMs!);
      }
    }
    if (!moment.hitstop) resumeSeats();
    if (!moment.hitstop || !wasHitstop) {
      if (ghost) {
        ghost.track.poseAt(ghost.step, ghostFrame.poses);
        ghostFrame.distanceM = ghost.track.distanceAt(ghost.step);
      }
      view.render(state, inputs, moment.hitstop ? 0 : dtSec, moment, ghost && ghostFrame);
      hud = {
        distanceM: state.distanceM,
        elapsedMs: state.elapsedMs,
        ghostDistanceM: ghost && ghostFrame.distanceM,
      };
    }
    wasHitstop = moment.hitstop;

    if (import.meta.env.DEV) {
      window.__funyaojiGame = {
        distanceM: state.distanceM,
        elapsedMs: state.elapsedMs,
        ended: state.status === "ended",
        get speech() {
          return view.speech;
        },
        moment: moment.moment,
        get sfx() {
          return view.sfx;
        },
        scene,
        stage: stageOf(mode),
        practice: practicing,
        mode,
        hurdles: state.hurdles ?? [],
        get support() {
          return view.support;
        },
        torso: state.poses.torso,
        joints: Object.fromEntries(
          Object.entries(readout!.joints).map(([joint, { angle }]) => [joint, angle]),
        ) as Record<Joint, number>,
      };
    }
    if (ending && !reported && (moment.goal || moment.impact?.end)) {
      reported = true;
      // ゴールは FINISH の間、プレイ中の表示を残す。呼び出し側が stop({ showResult }) で結果にする
      if (ending.result.outcome !== "goal") setScene("result", nowMs);
      onEnd(ending.result, ending.speech);
    }
    frames.push({ at: nowMs, intervalMs, callbackMs: performance.now() - nowMs, advanceMs, steps });
    trimFrames(nowMs);
  });

  return {
    hud: () => hud,
    perf() {
      trimFrames(performance.now());
      let intervals = 0;
      let intervalTotal = 0;
      let intervalMax = 0;
      let callbackTotal = 0;
      let advanceTotal = 0;
      let steps = 0;
      for (const frame of frames) {
        if (frame.intervalMs !== undefined) {
          intervals++;
          intervalTotal += frame.intervalMs;
          intervalMax = Math.max(intervalMax, frame.intervalMs);
        }
        callbackTotal += frame.callbackMs;
        advanceTotal += frame.advanceMs;
        steps += frame.steps;
      }
      return {
        fps: frames.length,
        frameAvgMs: intervals ? intervalTotal / intervals : undefined,
        frameMaxMs: intervals ? intervalMax : undefined,
        callbackAvgMs: frames.length ? callbackTotal / frames.length : undefined,
        stepAvgMs: steps ? advanceTotal / steps : undefined,
      };
    },
    setSeats(seats) {
      if (wasHitstop) pendingSeats = seats;
      else view.setSeats(seats);
    },
    inputLog: () => inputLog?.log(),
    reset(nextMode, playback, ghostTrack) {
      mode = nextMode;
      clock = playback ? new PlaybackClock(playback) : undefined;
      inputLog = clock ? undefined : new InputLogRecorder();
      // 見本の間は影を出さない
      ghost =
        ghostTrack && !playback
          ? { track: ghostTrack, step: 0, pending: 0, goalReported: false }
          : undefined;
      reportedPlaybackExhaustion = false;
      sim.free();
      const course = courseFor(mode);
      sim = new Sim(gameSimOptions(mode));
      hurdlesDown = 0;
      view.setCourse(course);
      practicing = false;
      reported = false;
      stopped = false;
      view.setStage(stageOf(mode));
      resetExpression();
      resetMoments();
      view.setSupport(hasSupport(mode) ? "attached" : "none");
      view.setSweating(mode === "hard");
      setScene("countdown");
    },
    start() {
      sim.start();
      running = !stopped && sim.state().status === "running";
      // 合図の前に切りそこねても（タイマーの遅れ）、プレイ中に吊ったままにしない
      if (hasSupport(mode)) view.setSupport("cut");
      setScene("playing");
    },
    cutSupport() {
      if (scene === "countdown" && hasSupport(mode)) view.setSupport("cut");
    },
    practice(nextMode) {
      mode = nextMode;
      clock = undefined;
      inputLog = undefined;
      ghost = undefined;
      sim.free();
      // 練習は吊った脚を動かすだけなので、ハード以外は障害物の無いノーマルの物理で吊り、障害物を置かず、出さない
      sim = new Sim({ ...modeSimOptions(mode === "hard" ? "hard" : "normal"), practice: true });
      hurdlesDown = 0;
      view.setCourse([]);
      practicing = true;
      reported = false;
      stopped = false;
      view.setStage(stageOf(mode));
      resetExpression();
      resetMoments();
      view.setSupport("none");
      view.setSweating(mode === "hard");
      setScene("lobby");
    },
    stop(options) {
      // 描画は続けるので、止めた場所の絵が残る。終わりの知らせも出さない
      stopped = true;
      running = false;
      if (!reported) {
        moments.cancelImpact(performance.now());
        view.resetMoments();
        view.say(undefined);
      }
      reported = true;
      // ルームを閉じたときにも止めるので、結果の画面にするのは頼まれたときだけ
      if (options?.showResult) setScene("result");
      return Math.max(0, sim.state().distanceM);
    },
    throwBall() {
      return running && !stopped && sim.throwBall(randomThrow());
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      view.destroy();
      sim.free();
    },
  };
}
