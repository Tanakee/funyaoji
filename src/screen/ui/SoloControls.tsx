import { useEffect, useRef, type CSSProperties, type PointerEvent } from "react";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import type { Joint } from "../../shared/messages.ts";
import { formatDistance, formatTime } from "../game/format.ts";
import { GOAL_M } from "../game/index.ts";
import { KEYBOARD_KEYS } from "../game/keyboard.ts";
import type { ScreenSession, ScreenView } from "./session.ts";
import { PHONE_LAYOUT_QUERY, TOUCH_QUERY, useMediaQuery } from "./soloPad.ts";
import { SoloPuppet, SoloPuppetName } from "./SoloPuppet.tsx";

/** カウントダウンに入ってから、走りのボタン（見本を見る・やり直す・自分で走る）を受け付けるまでの時間（ms） */
const RUN_ACTIONS_GUARD_MS = 500;

export function SoloControls({
  session,
  view,
  finished,
}: {
  session: ScreenSession;
  view: ScreenView;
  finished: boolean;
}) {
  const phone = useMediaQuery(PHONE_LAYOUT_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  const demo = view.soloDemo !== undefined;

  // ロビーと結果のボタンを続けて2回押すと、2回目が同じ所に出たこのボタンに当たる。出てすぐの間は受け付けない
  const shownAt = useRef(Infinity);
  useEffect(() => {
    shownAt.current = performance.now();
  }, []);
  const settled = () => performance.now() - shownAt.current >= RUN_ACTIONS_GUARD_MS;

  // 画面が隠れると、指を離したことが届かないことがある
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") session.releaseKeys();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [session]);

  return (
    <div className="solo-controls">
      {!finished && (
        <div className="solo-run-actions">
          {session.hasDemo(view.mode) && (
            <button
              type="button"
              className="solo-button"
              aria-pressed={demo}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => settled() && session.watchDemo()}
            >
              見本を見る
            </button>
          )}
          <button
            type="button"
            className="solo-button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => settled() && session.restart()}
          >
            {demo ? "自分で走る" : "やり直す"} <kbd>Space</kbd>
          </button>
          {view.soloDemo?.exhausted && (
            <small className="solo-demo-warning" role="status">
              見本の記録が先に終わりました
            </small>
          )}
          {view.soloGhostRun?.goalTimeMs !== undefined && (
            <small className="solo-demo-warning solo-ghost-goal" role="status">
              AI がゴール {formatTime(view.soloGhostRun.goalTimeMs)} 秒
            </small>
          )}
        </div>
      )}
      {[SEATS.slice(0, 2), SEATS.slice(2)].map((group) => (
        <div className="solo-keys" key={group[0]}>
          {group.map((joint) => (
            <SoloKey
              session={session}
              joint={joint}
              key={joint}
              finished={finished}
              phone={phone}
              demo={demo}
              letter={!phone || !touch ? KEYBOARD_KEYS[joint].label : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * 縦向きで、ゲームの画面の上の帯に出す距離・タイム・道のり。Canvas の中に描くと上から下りる手に重なるので、外に出す。
 * 横向きと PC では出さず、Canvas の中の HUD を使う（solo.css）
 */
export function SoloHud({ session }: { session: ScreenSession }) {
  const distance = useRef<HTMLElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const route = useRef<HTMLDivElement>(null);
  const ai = useRef<HTMLElement>(null);

  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const hud = session.gameHud();
      if (hud && distance.current && time.current && route.current) {
        distance.current.textContent = formatDistance(hud.distanceM);
        time.current.textContent = `${formatTime(hud.elapsedMs)}秒`;
        const progress = Math.min(1, Math.max(0, hud.distanceM / GOAL_M));
        route.current.style.setProperty("--progress", String(progress));
      }
      // AI の影と走っているときだけ、道のりに AI の印を出す
      if (hud && ai.current) {
        ai.current.hidden = hud.ghostDistanceM === undefined;
        const aiProgress = Math.min(1, Math.max(0, (hud.ghostDistanceM ?? 0) / GOAL_M));
        route.current?.style.setProperty("--ai-progress", String(aiProgress));
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [session]);

  return (
    <div className="solo-hud" aria-hidden="true">
      <p>
        <strong ref={distance}>0.0</strong>m<span ref={time}>0.00秒</span>
      </p>
      <div className="solo-hud-route" ref={route}>
        <span>0</span>
        <i>
          <b ref={ai} hidden>
            AI
          </b>
        </i>
        <span>{GOAL_M}m</span>
      </div>
    </div>
  );
}

/** 押した瞬間に、指で触っていると分かるように短く震わせる（震えない端末と、iPhone の Safari では何もしない） */
const PRESS_VIBRATE_MS = 8;

/**
 * 押している間だけ、その関節のキーを押したのと同じに効くボタン。指を何本でも同時に置ける。
 */
function SoloKey({
  session,
  joint,
  finished,
  phone,
  demo,
  letter,
}: {
  session: ScreenSession;
  joint: Joint;
  finished: boolean;
  phone: boolean;
  demo: boolean;
  letter: string | undefined;
}) {
  const { name, color, textOnColor } = JOINT_DISPLAY[joint];
  const button = useRef<HTMLButtonElement>(null);
  // このボタンに置いている指（pointerId）
  const pointers = useRef(new Set<number>());

  // キーで押したときと、見本の入力で糸を引いたときも光る。
  // やり直しや画面が隠れたときに向こうでボタンが離されたら、置いていた指も忘れる
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      if (!session.isKeyPressed(joint)) pointers.current.clear();
      button.current?.toggleAttribute("data-pressed", session.isJointPulled(joint));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [session, joint]);

  function lift(event: PointerEvent<HTMLButtonElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size === 0) session.pressKey(joint, false);
  }

  return (
    <button
      ref={button}
      type="button"
      className="solo-key"
      style={
        { "--joint-color": color, "--joint-text": textOnColor, "--joint": color } as CSSProperties
      }
      aria-label={letter ? `${name}（${letter}）` : name}
      tabIndex={-1}
      disabled={finished}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        if (demo) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.add(event.pointerId);
        session.pressKey(joint, true);
        // 次のフレームを待たずに、押した見た目にする
        event.currentTarget.toggleAttribute("data-pressed", true);
        if (event.pointerType === "touch") navigator.vibrate?.(PRESS_VIBRATE_MS);
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onLostPointerCapture={lift}
      onContextMenu={(event) => event.preventDefault()}
    >
      {phone ? (
        <>
          <SoloPuppetName joint={joint} letter={letter} />
          <SoloPuppet session={session} joint={joint} />
        </>
      ) : (
        <>
          <kbd>{KEYBOARD_KEYS[joint].label}</kbd>
          <span>{name}</span>
        </>
      )}
    </button>
  );
}
