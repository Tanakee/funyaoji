import { useState, type CSSProperties } from "react";
import * as v from "valibot";
import { JOINTS, type InputMethod, type Joint } from "../shared/messages.ts";
import { TeamName } from "../shared/team-name.ts";
import { UncleFigure } from "../shared/uncle-figure/UncleFigure.tsx";
import { CameraPreview } from "./camera/CameraPreview.tsx";
import { Gauge } from "./Gauge.tsx";
import { JOINT_LABELS } from "./joints.ts";

export const TILT_ICON = (
  <svg className="tilt-icon" viewBox="0 0 64 44" aria-hidden="true">
    <path d="M2 40 H26 L32 31 H8 Z" />
    <rect x="45" y="3" width="17" height="38" rx="4" />
    <path d="M19 26 Q27 8 40 11 M34 6 L40 11 L33 14 M50 8.5 H57" fill="none" />
  </svg>
);

function LobbyPlayers({ count }: { count: number }) {
  const remaining = JOINTS.length - count;
  return (
    <p className="lobby-players">
      <strong>
        {count} / {JOINTS.length}人
      </strong>
      {remaining > 0 ? <span>あと{remaining}人</span> : null}
    </p>
  );
}

export function Lobby({
  room,
  joint,
  count,
  input,
  teamName,
  leaving,
  onLeave,
  onStart,
  onSetTeamName,
}: {
  room: string | undefined;
  joint: Joint;
  count: number;
  input: InputMethod;
  teamName: string | undefined;
  leaving: boolean;
  onLeave: () => void;
  onStart: () => void;
  onSetTeamName: (name: string) => void;
}) {
  const label = JOINT_LABELS[joint];
  const [draft, setDraft] = useState<string>();
  const blank = draft !== undefined && draft.normalize("NFKC").trim() === "";
  const validation = draft === undefined || blank ? undefined : v.safeParse(TeamName, draft);
  const error = validation?.success === false ? validation.issues[0].message : undefined;

  function submitTeamName() {
    if (leaving || draft === undefined || error !== undefined) return;
    // 変えていない名前は送らない
    if (!blank && validation?.success && validation.output !== teamName) onSetTeamName(draft);
    setDraft(undefined);
  }

  return (
    <section className="lobby phone-content" style={{ "--joint": label.color } as CSSProperties}>
      <div className="lobby-figure">
        <UncleFigure pose="hanging" highlight={joint} enter />
      </div>
      <h1 className="joint-name">{label.name}</h1>
      <div className="lobby-controls">
        {input === "camera" ? (
          <>
            <CameraPreview />
            <p className="joint-hint">
              <span>{label.cameraHint}</span>
            </p>
          </>
        ) : (
          <p className="joint-hint">
            {TILT_ICON}
            <span>{label.tiltHint}</span>
          </p>
        )}
        <Gauge input={input} />
      </div>
      <LobbyPlayers count={count} />
      <p className="room lobby-room">
        ルームコード <b>{room}</b>
      </p>
      {teamName !== undefined && (
        <p className="lobby-team-name">
          チーム名 <b>{teamName}</b>
        </p>
      )}
      <div className="lobby-actions">
        {draft === undefined ? (
          <button
            type="button"
            className="phone-button team-name-button"
            disabled={leaving}
            onClick={() => setDraft(teamName ?? "")}
          >
            {teamName === undefined ? "チーム名をつける（なくてもよい）" : "チーム名を変える"}
          </button>
        ) : (
          <form className="lobby-team-name-form" onSubmit={(event) => event.preventDefault()}>
            <input
              type="text"
              aria-label="チーム名"
              aria-invalid={error !== undefined}
              aria-describedby={error === undefined ? undefined : "lobby-team-name-error"}
              autoFocus
              enterKeyHint="done"
              disabled={leaving}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // 日本語の変換を確定する Enter では送らない
                if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
                  return;
                event.preventDefault();
                submitTeamName();
              }}
            />
            {error !== undefined && (
              <p id="lobby-team-name-error" role="alert">
                {error}
              </p>
            )}
            <div className="lobby-team-name-buttons">
              <button
                type="button"
                className="phone-button team-name-button"
                disabled={leaving || error !== undefined}
                onClick={submitTeamName}
              >
                決める
              </button>
              <button
                type="button"
                className="phone-button team-name-button"
                onClick={() => setDraft(undefined)}
              >
                やめる
              </button>
            </div>
          </form>
        )}
        {count === JOINTS.length ? (
          <button
            type="button"
            className="phone-button start-button"
            disabled={leaving}
            onClick={onStart}
          >
            スタート
          </button>
        ) : null}
        <button
          type="button"
          className="phone-button leave-button"
          disabled={leaving}
          onClick={onLeave}
        >
          {leaving ? "抜けています" : "抜ける"}
        </button>
      </div>
    </section>
  );
}
