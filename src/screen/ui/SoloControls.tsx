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
  const controls = useRef<HTMLDivElement>(null);

  // キーボードや見本で動いた分もつまみに映す
  useEffect(() => {
    const tracks = Array.from(
      controls.current?.querySelectorAll<HTMLDivElement>(".solo-track") ?? [],
    );
    let frame = requestAnimationFrame(function tick() {
      tracks.forEach((track, index) => {
        const value = String(session.readInput(SEATS[index]));
        track.style.setProperty("--value", value);
        track.setAttribute("aria-valuenow", value);
      });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [session]);

  return (
    <div className="solo-controls" ref={controls}>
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
        <div className="solo-strips" key={group[0]}>
          {group.map((joint) => (
            <SoloStrip session={session} joint={joint} key={joint} finished={finished} />
          ))}
        </div>
      ))}
    </div>
  );
}

function SoloStrip({
  session,
  joint,
  finished,
}: {
  session: ScreenSession;
  joint: Joint;
  finished: boolean;
}) {
  const { name, color, textOnColor } = JOINT_DISPLAY[joint];
  const hip = joint.endsWith("Hip");
  const pointer = useRef<number | null>(null);

  // 指を置いた高さを入力にする。つまみの外に出ても追いかける
  function setFrom(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    session.setInput(joint, 1 - (event.clientY - rect.top) / rect.height);
  }

  return (
    <div
      className="solo-strip"
      style={{ "--joint-color": color, "--joint-text": textOnColor } as CSSProperties}
    >
      <div className="solo-strip-label">
        <kbd>{KEYBOARD_KEYS[joint].label}</kbd>
        <span>{name}</span>
      </div>
      <div
        className="solo-track"
        role="slider"
        aria-label={name}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={session.readInput(joint)}
        aria-disabled={finished}
        onPointerDown={(event) => {
          if (finished || event.button !== 0 || pointer.current !== null) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer.current = event.pointerId;
          session.grab(joint, true);
          setFrom(event);
        }}
        onPointerMove={(event) => {
          if (pointer.current === event.pointerId) setFrom(event);
        }}
        onLostPointerCapture={(event) => {
          if (pointer.current !== event.pointerId) return;
          pointer.current = null;
          session.grab(joint, false);
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div className="solo-track-fill" />
        <span aria-hidden="true">{hip ? "前" : "曲げる"}</span>
        <span aria-hidden="true">{hip ? "後ろ" : "伸ばす"}</span>
      </div>
    </div>
  );
}
