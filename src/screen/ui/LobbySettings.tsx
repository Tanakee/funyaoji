import { INPUT_METHODS } from "../../shared/messages.ts";
import { INPUT_LABELS } from "./Lobby.tsx";
import type { ScreenSession, ScreenView } from "./session.ts";

/** 野次の玉入れの玉の、あり・なし */
const BALL_OPTIONS = [
  { balls: true, label: "あり" },
  { balls: false, label: "なし" },
] as const;

/**
 * 運営のメニューの、ロビーでだけ出す欄。操作方法と、野次の玉入れの玉のあり・なしを置く。
 * モードはロビーの「本日の種目」の札、チーム名は「出場チーム」の札で決める（docs/screens.md の「運営の操作」）
 */
export function LobbySettings({ session, view }: { session: ScreenSession; view: ScreenView }) {
  return (
    <>
      <InputMethodField session={session} view={view} />
      <fieldset className="input-field">
        <legend>野次の玉入れの玉</legend>
        {BALL_OPTIONS.map(({ balls, label }) => (
          <label key={label} className="input-option">
            <input
              type="radio"
              name="balls"
              value={label}
              checked={view.balls === balls}
              onChange={() => session.setBalls(balls)}
            />
            <span>{label}</span>
          </label>
        ))}
        <p>
          {view.balls
            ? "順番待ちと野次専門の人がスマホを振ると、おじさんに玉が飛んでくる"
            : "玉は飛んでこない。野次のスタンプは出る"}
        </p>
      </fieldset>
    </>
  );
}

function InputMethodField({ session, view }: { session: ScreenSession; view: ScreenView }) {
  return (
    <fieldset className="input-field">
      <legend>操作方法</legend>
      {INPUT_METHODS.map((input) => (
        <label key={input} className="input-option">
          <input
            type="radio"
            name="input-method"
            value={input}
            checked={view.input === input}
            onChange={() => session.setInputMethod(input)}
          />
          <span>{INPUT_LABELS[input]}</span>
        </label>
      ))}
      <p>
        {view.input === "tilt"
          ? "スマホを立てると糸が引かれる"
          : "前面カメラに映した人差し指を曲げると糸が引かれる"}
      </p>
    </fieldset>
  );
}
