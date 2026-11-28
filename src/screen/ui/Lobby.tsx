import { JOINTS, type InputMethod, type Mode } from "../../shared/messages.ts";
import { isFull } from "./flow.ts";
import { QrCode } from "./QrCode.tsx";
import { canOperate, type ScreenSession, type ScreenView } from "./session.ts";

/** モードの呼び名（docs/game.md の「モード」） */
export const MODE_LABELS: Record<Mode, string> = {
  normal: "ノーマル",
  hard: "ハード",
  obstacle: "障害物",
};

/** 操作方法の呼び名（docs/game.md の「操作方法」） */
export const INPUT_LABELS: Record<InputMethod, string> = { tilt: "傾き", camera: "カメラ" };

/** ヘッダーに出す、モードと操作方法（ランキングはこの組ごとに分かれる） */
export function modeLabel(mode: Mode, input: InputMethod): string {
  return `${MODE_LABELS[mode]}モード・${INPUT_LABELS[input]}`;
}

export function Lobby({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const { room, joints } = view;
  const full = isFull(joints);
  const ready = full && view.teamNameError === undefined;
  return (
    <main className="overlay lobby">
      <header className="screen-header">
        <div className="brand-mark" aria-hidden="true">
          ふ
        </div>
        <div className="brand-name">ふにゃおじ</div>
        <span className="header-mode">{modeLabel(view.mode, view.input)}</span>
      </header>

      <div className="lobby-layout">
        <section className="lobby-join" aria-label="参加の方法">
          <p className="lobby-lead">スマホで QR コードを読んで参加</p>
          {room.status === "ready" && <Join roomCode={room.roomCode} />}
        </section>

        <section className="lobby-players" aria-label="参加している人">
          <h1 className="lobby-count">
            <strong>{joints.length}</strong> / {JOINTS.length} 人
          </h1>
          <div className="lobby-start">
            <p className={ready ? "start-row start-row--ready" : "start-row"}>
              <kbd>Space</kbd>
              <span>
                {full
                  ? ready
                    ? "押して開始"
                    : "チーム名を直してから開始"
                  : "4人そろったら、押して開始"}
              </span>
            </p>
            {view.debug.enabled && (
              <>
                <p className="start-row start-row--debug">
                  <kbd>Enter</kbd>
                  <span>デバッグ開始（空きの関節はキーボード操作）</span>
                </p>
                <button
                  type="button"
                  className="debug-button debug-button--start"
                  disabled={!canOperate(view)}
                  onClick={() => session.startDebug()}
                >
                  デバッグ開始
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

function Join({ roomCode }: { roomCode: string }) {
  const url = new URL("/play", location.href);
  url.searchParams.set("room", roomCode);
  return (
    <>
      <QrCode text={url.href} />
      <div className="room-code">
        <span className="room-code-label">ルームコード</span>
        <strong className="room-code-value">{roomCode}</strong>
      </div>
      <p className="lobby-manual-url">QR を読めないとき：{url.origin}/play</p>
    </>
  );
}
