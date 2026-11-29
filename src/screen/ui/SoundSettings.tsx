import { useEffect, useRef } from "react";
import { SoundIcon } from "./icons.tsx";
import type { ScreenSession, ScreenView } from "./session.ts";

/**
 * 音を消す・戻すボタンと、音量のつまみ（0〜10）。運営のメニューと、「はじめる」の画面の「はじめる前に」の札で使う。
 * つまみを動かすと音が戻り、離したときに参加の音を1回鳴らして大きさを聞かせる（ScreenSession.previewVolume）
 */
export function SoundSettings({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const { muted, unavailable, volume } = view.audio;
  const level = Math.round(volume * 10);
  const slider = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = slider.current;
    if (!input) return;
    // ドラッグ中は音量だけを変え、操作が確定したときに試聴音を鳴らす。
    const preview = () => session.previewVolume();
    input.addEventListener("change", preview);
    return () => input.removeEventListener("change", preview);
  }, [session]);

  return (
    <fieldset className="sound-field" data-muted={muted || undefined}>
      <legend>音量</legend>
      <button
        type="button"
        aria-pressed={muted}
        aria-label={muted ? "音を出す" : "音を消す"}
        onClick={() => session.toggleMute()}
      >
        <SoundIcon muted={muted} />
      </button>
      <input
        ref={slider}
        type="range"
        min={0}
        max={10}
        step={1}
        value={level}
        aria-label="音量"
        onChange={(event) => session.setVolume(event.currentTarget.valueAsNumber / 10)}
      />
      <output>{level}</output>
      {unavailable && <p>音を利用できません</p>}
    </fieldset>
  );
}
