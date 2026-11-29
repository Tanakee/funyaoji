import { useEffect, useRef, useState } from "react";
import {
  HECKLE_INTERVAL_MS,
  HECKLE_LABELS,
  HECKLE_STAMPS,
  THROW_INTERVAL_MS,
  type HeckleStamp,
} from "../shared/heckle.ts";
import { canHeckle, canThrow, type RoomPhase } from "./model.ts";
import {
  SHAKE_THRESHOLD,
  motionGranted,
  requestMotionPermission,
  startListeningShake,
} from "./shake.ts";

/**
 * 野次のスタンプのボタン。順番待ちと野次専門の画面に出す。
 * 押せるのはプレイ中（カウントダウンが終わってから）だけ。押したら HECKLE_INTERVAL_MS は押せない
 */
export function HecklePad({
  phase,
  onHeckle,
  onThrow,
}: {
  phase: RoomPhase | undefined;
  onHeckle: (stamp: HeckleStamp) => boolean;
  /** 玉入れの玉を投げる。送れたら true */
  onThrow: () => boolean;
}) {
  const open = useOpen(phase, canHeckle);
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), HECKLE_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [cooling]);

  return (
    <section className="heckle-pad" aria-label="野次">
      <p className="heckle-hint">{open ? "野次をとばそう" : "プレイが始まったら野次れるよ"}</p>
      <div className="heckle-buttons">
        {HECKLE_STAMPS.map((stamp) => (
          <button
            key={stamp}
            type="button"
            className="phone-button heckle-button"
            disabled={!open || cooling}
            onClick={() => {
              if (onHeckle(stamp)) setCooling(true);
            }}
          >
            {HECKLE_LABELS[stamp]}
          </button>
        ))}
      </div>
      <ThrowPad phase={phase} onThrow={onThrow} />
    </section>
  );
}

/** 振った直後に「えいっ！」を出しておく時間 */
const THROWN_SHOW_MS = 800;

/**
 * 玉入れの玉。スマホを振ると投げる（docs/game.md の「玉入れの玉」）。
 * 投げられるのは玉ありのプレイ中（カウントダウンが終わってから）だけ。投げたら THROW_INTERVAL_MS は投げない。
 * iOS は動きの読み取りに許可が要るので、先にボタンで許可を求める
 */
function ThrowPad({ phase, onThrow }: { phase: RoomPhase | undefined; onThrow: () => boolean }) {
  const open = useOpen(phase, canThrow);
  const [motion, setMotion] = useState<"ask" | "asking" | "on" | "denied">(() =>
    motionGranted() ? "on" : "ask",
  );
  const [cooling, setCooling] = useState(false);
  const [thrown, setThrown] = useState(false);
  const throwRef = useRef(onThrow);
  throwRef.current = onThrow;

  useEffect(() => {
    if (motion !== "on" || !open || cooling) return;
    return startListeningShake(() => {
      if (!throwRef.current()) return;
      setCooling(true);
      setThrown(true);
      navigator.vibrate?.(40);
    });
  }, [motion, open, cooling]);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), THROW_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [cooling]);
  useEffect(() => {
    if (!thrown) return;
    const timer = setTimeout(() => setThrown(false), THROWN_SHOW_MS);
    return () => clearTimeout(timer);
  }, [thrown]);

  const playing = phase?.kind === "playing";
  const hint =
    motion === "denied"
      ? "動きの読み取りが許可されなかったので、玉は投げられません"
      : playing && phase.balls === false
        ? "このプレイは玉なし"
        : !open
          ? "プレイが始まったら、スマホを振って玉を投げられるよ"
          : motion !== "on"
            ? "下のボタンを押すと、スマホを振って玉を投げられるよ"
            : thrown
              ? "えいっ！"
              : cooling
                ? "次の玉まで少し待ってね"
                : "スマホを振ると、おじさんに玉が飛んでいく！";

  return (
    <div className={`throw-pad${open && motion === "on" && !cooling ? " throw-pad--ready" : ""}`}>
      <p className="throw-hint" role="status">
        {hint}
      </p>
      {DEBUG && motion === "on" && <ShakeDebug />}
      {(motion === "ask" || motion === "asking") && (
        <button
          type="button"
          className="phone-button throw-button"
          disabled={motion === "asking"}
          onClick={async () => {
            setMotion("asking");
            setMotion((await requestMotionPermission()) ? "on" : "denied");
          }}
        >
          振って投げられるようにする
        </button>
      )}
    </div>
  );
}

/** 野次（can）を送れるか。カウントダウンの終わる時刻に、表示を変える */
function useOpen(
  phase: RoomPhase | undefined,
  can: (phase: RoomPhase | undefined, now: number) => boolean,
): boolean {
  const [open, setOpen] = useState(() => can(phase, performance.now()));
  useEffect(() => {
    const now = performance.now();
    setOpen(can(phase, now));
    if (phase?.kind !== "playing" || phase.countdown === undefined) return;
    const wait = phase.countdown.endsAt - now;
    if (wait <= 0) return;
    const timer = setTimeout(() => setOpen(can(phase, performance.now())), wait);
    return () => clearTimeout(timer);
  }, [phase, can]);
  return open;
}

/** /play?debug のときだけ、振ったかの見分けを確かめる表示を出す */
const DEBUG = new URLSearchParams(globalThis.location?.search ?? "").has("debug");

/**
 * 振ったかの見分けの確かめ（/play?debug）。直近1秒のいちばん強い加速度と、振ったと数えた回数を出す。
 * プレイ中でなくても数える（玉は投げない）
 */
function ShakeDebug() {
  const [view, setView] = useState({ peak: 0, shakes: 0, source: "-" });
  useEffect(() => {
    const samples: { at: number; magnitude: number }[] = [];
    let shakes = 0;
    let source = "-";
    const stop = startListeningShake(
      () => shakes++,
      (sample) => {
        source =
          sample.source === "plain"
            ? "重力なし"
            : sample.source === "estimated"
              ? "重力込みから推定"
              : "-";
        if (sample.magnitude !== undefined) {
          samples.push({ at: performance.now(), magnitude: sample.magnitude });
        }
      },
    );
    const timer = setInterval(() => {
      const since = performance.now() - 1000;
      while (samples.length > 0 && samples[0]!.at < since) samples.shift();
      const peak = samples.reduce((max, s) => Math.max(max, s.magnitude), 0);
      setView({ peak, shakes, source });
    }, 200);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, []);
  return (
    <p className="throw-debug">
      直近1秒の最大 {view.peak.toFixed(1)} m/s²（閾値 {SHAKE_THRESHOLD}）・振った回数 {view.shakes}
      ・{view.source}
    </p>
  );
}
