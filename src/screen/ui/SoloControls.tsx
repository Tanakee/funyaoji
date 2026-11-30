import { useEffect, useRef, type CSSProperties, type PointerEvent } from "react";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import type { Joint } from "../../shared/messages.ts";
import { formatDistance, formatTime } from "../game/format.ts";
import { GOAL_M } from "../game/index.ts";
import { KEYBOARD_KEYS } from "../game/keyboard.ts";
import type { ScreenSession } from "./session.ts";
import {
  PHONE_LAYOUT_QUERY,
  showsKeyLetters,
  TOUCH_QUERY,
  useMediaQuery,
  type SoloPad,
} from "./soloPad.ts";
import { SoloPuppet, SoloPuppetName } from "./SoloPuppet.tsx";

export function SoloControls({
  session,
  autoplay,
  finished,
  pad,
}: {
  session: ScreenSession;
  autoplay: boolean;
  finished: boolean;
  pad: SoloPad;
}) {
  const phone = useMediaQuery(PHONE_LAYOUT_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  // PC の横長の画面は、どの案でもキーの字の小さな札にする
  const look = phone ? pad : "c";

  // 画面が隠れると、指を離したことが届かないことがある
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") session.releaseKeys();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [session]);

  return (
    <div className="solo-controls" data-pad={look}>
      {!finished && (
        <div className="solo-run-actions">
          <button
            type="button"
            className="solo-button"
            aria-pressed={autoplay}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => session.setAutoplay(!autoplay)}
          >
            見本を見る
          </button>
          <button
            type="button"
            className="solo-button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => session.restart()}
          >
            やり直す <kbd>Space</kbd>
          </button>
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
              look={look}
              letter={showsKeyLetters(look, touch) ? KEYBOARD_KEYS[joint].label : undefined}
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

  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const hud = session.gameHud();
      if (hud && distance.current && time.current && route.current) {
        distance.current.textContent = formatDistance(hud.distanceM);
        time.current.textContent = `${formatTime(hud.elapsedMs)}秒`;
        const progress = Math.min(1, Math.max(0, hud.distanceM / GOAL_M));
        route.current.style.setProperty("--progress", String(progress));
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
        <i />
        <span>{GOAL_M}m</span>
      </div>
    </div>
  );
}

/** 押した瞬間に、指で触っていると分かるように短く震わせる（震えない端末と、iPhone の Safari では何もしない） */
const PRESS_VIBRATE_MS = 8;

/**
 * 押している間だけ、その関節のキーを押したのと同じに効くボタン。指を何本でも同時に置ける。
 * look が a・b のときは、4人で遊ぶときのスマホの画面のように、部位の名前の帯と、糸を持つ手と部位の絵を出す（SoloPuppet）。
 * c のときは、キーの字と部位の名前を出す
 */
function SoloKey({
  session,
  joint,
  finished,
  look,
  letter,
}: {
  session: ScreenSession;
  joint: Joint;
  finished: boolean;
  look: SoloPad;
  letter: string | undefined;
}) {
  const { name, color, textOnColor } = JOINT_DISPLAY[joint];
  const button = useRef<HTMLButtonElement>(null);
  // このボタンに置いている指（pointerId）
  const pointers = useRef(new Set<number>());

  // 押している見た目は、キーボードの側で決める（キーで押したときも光る）。
  // やり直しや画面が隠れたときに向こうでボタンが離されたら、置いていた指も忘れる
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      if (!session.isKeyPressed(joint)) pointers.current.clear();
      button.current?.toggleAttribute("data-pressed", session.isKeyHeld(joint));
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
      {look === "c" ? (
        <>
          <kbd>{KEYBOARD_KEYS[joint].label}</kbd>
          <span>{name}</span>
        </>
      ) : (
        <>
          <SoloPuppetName joint={joint} letter={letter} />
          <SoloPuppet session={session} joint={joint} live={look === "a"} />
        </>
      )}
    </button>
  );
}
