import { useEffect, useRef, type CSSProperties, type PointerEvent } from "react";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import type { Joint } from "../../shared/messages.ts";
import { KEYBOARD_KEYS } from "../game/keyboard.ts";
import type { ScreenSession } from "./session.ts";

export function SoloControls({
  session,
  autoplay,
  finished,
}: {
  session: ScreenSession;
  autoplay: boolean;
  finished: boolean;
}) {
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
            <SoloKey session={session} joint={joint} key={joint} finished={finished} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** 押している間だけ、その関節のキーを押したのと同じに効くボタン。指を何本でも同時に置ける */
function SoloKey({
  session,
  joint,
  finished,
}: {
  session: ScreenSession;
  joint: Joint;
  finished: boolean;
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
      style={{ "--joint-color": color, "--joint-text": textOnColor } as CSSProperties}
      aria-label={`${name}（${KEYBOARD_KEYS[joint].label}）`}
      tabIndex={-1}
      disabled={finished}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.add(event.pointerId);
        session.pressKey(joint, true);
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onLostPointerCapture={lift}
      onContextMenu={(event) => event.preventDefault()}
    >
      <kbd>{KEYBOARD_KEYS[joint].label}</kbd>
      <span>{name}</span>
    </button>
  );
}
