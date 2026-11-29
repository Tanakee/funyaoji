import { useEffect, useRef, useState } from "react";
import { screenGate, type GateLayout } from "./gate.ts";
import { FullscreenIcon, GearIcon, SoundIcon } from "./icons.tsx";
import { LobbySettings } from "./LobbySettings.tsx";
import type { ScreenSession, ScreenView } from "./session.ts";
import { SoundSettings } from "./SoundSettings.tsx";

/**
 * 運営は、メニューを閉じたあと Space で開始する。ボタンにフォーカスが残ると、Space がそのボタンを押し直すので、
 * クリックではフォーカスを移さず、メニューと確認画面を閉じたらフォーカスを外す
 */
const keepFocus = (event: React.MouseEvent) => event.preventDefault();
const releaseFocus = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

/** 各画面に共通の運営の操作。ルームの寿命はセッションが持つ。 */
export function OperatorControls({
  session,
  view,
  gateLayout,
}: {
  session: ScreenSession;
  view: ScreenView;
  gateLayout: GateLayout;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [fullscreenError, setFullscreenError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = view.recreation.status === "creating" || view.recreation.status === "closing";
  const canRecreate =
    view.room.status === "ready" && view.room.connection.status === "open" && !busy;
  const gate = screenGate(view)?.kind;
  // 読み込み中とお知らせ型には、ボタンを置かない。「はじめる」の画面は、?gate=b のときだけ置く
  // （既定の a は、画面の中の「はじめる前に」の札で設定する。docs/screens.md の「右下のボタン」）
  const hidden =
    gate === "loading" || gate === "notice" || (gate === "start" && gateLayout === "a");
  useEffect(() => {
    const changed = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const first = panel.current?.querySelector<HTMLElement>(
      "input:not(:disabled), button:not(:disabled)",
    );
    (first ?? panel.current)?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target))
        setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      // 日本語入力の変換を取り消す Esc では閉じない
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      setMenuOpen(false);
      releaseFocus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menuOpen]);
  useEffect(() => {
    setMenuOpen(false);
    if (hidden) dialog.current?.close();
  }, [gate, hidden, view.flow.kind]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setFullscreenError("");
    } catch {
      setFullscreenError("全画面にできませんでした");
    }
  };
  if (hidden) return null;
  return (
    <div
      ref={container}
      className={`operator-controls${view.flow.kind === "playing" || view.flow.kind === "finish" ? " operator-controls--playing" : ""}`}
    >
      {view.recreation.status === "failed" && (
        <p className="operator-notice" role="alert">
          {view.recreation.message}
        </p>
      )}
      {fullscreenError && (
        <p className="operator-notice" role="alert">
          {fullscreenError}
        </p>
      )}
      <div className="operator-buttons" aria-label="運営の操作">
        <button
          type="button"
          aria-label="運営のメニュー"
          title="運営のメニュー"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          disabled={busy}
          onMouseDown={keepFocus}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <GearIcon />
        </button>
        <button
          type="button"
          aria-label={fullscreen ? "全画面を戻す" : "全画面にする"}
          title={fullscreen ? "全画面を戻す" : "全画面にする"}
          onMouseDown={keepFocus}
          onClick={() => void toggleFullscreen()}
        >
          <FullscreenIcon fullscreen={fullscreen} />
        </button>
        <button
          type="button"
          aria-label={view.audio.muted ? "音を出す" : "音を消す"}
          title={view.audio.muted ? "音を出す（M）" : "音を消す（M）"}
          aria-pressed={view.audio.muted}
          onMouseDown={keepFocus}
          onClick={() => session.toggleMute()}
        >
          <SoundIcon muted={view.audio.muted} />
        </button>
      </div>
      {menuOpen && (
        <div
          ref={panel}
          className="operator-menu"
          role="dialog"
          aria-label="運営のメニュー"
          tabIndex={-1}
        >
          <SoundSettings session={session} view={view} />
          {view.flow.kind === "lobby" && <LobbySettings session={session} view={view} />}
          <div>
            <button
              type="button"
              disabled={!canRecreate}
              onClick={() => {
                setMenuOpen(false);
                dialog.current?.showModal();
              }}
            >
              ルームを作り直す
            </button>
            {!canRecreate && (
              <p className="operator-recreate-note">接続を待ってから操作してください</p>
            )}
          </div>
        </div>
      )}
      <p className="operator-audio-status" role="status">
        {busy
          ? "ルームを作り直しています"
          : !menuOpen && view.audio.unavailable
            ? "音を利用できません"
            : ""}
      </p>
      <dialog
        ref={dialog}
        className="operator-dialog"
        aria-labelledby="reset-room-title"
        aria-describedby="reset-room-description"
        onClose={releaseFocus}
      >
        <h2 id="reset-room-title">ルームを作り直しますか？</h2>
        <p id="reset-room-description">
          今の参加者との接続を終了し、
          <br />
          新しいQRとルームコードを表示します。
        </p>
        <div className="operator-dialog-actions">
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => {
              dialog.current?.close();
              void session.recreateRoom();
            }}
          >
            作り直す
          </button>
        </div>
      </dialog>
    </div>
  );
}
