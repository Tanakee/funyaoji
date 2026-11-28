import { TEAM_NAME_MAX_LENGTH } from "../../shared/api.ts";
import { INPUT_METHODS, MODES, type Mode } from "../../shared/messages.ts";
import { INPUT_LABELS, MODE_LABELS } from "./Lobby.tsx";
import type { ScreenSession, ScreenView } from "./session.ts";

/** ロビーで、選んでいるモードの下に出す一言 */
const MODE_DESCRIPTIONS: Record<Mode, string> = {
  normal: "いつものおじさん",
  hard: "転びやすいおじさん",
  obstacle: "ハードルと階段を越える",
};

export function LobbySettings({ session, view }: { session: ScreenSession; view: ScreenView }) {
  // 入力欄が空で名前があるのは、前の走りで自動で付けた名前を、交代のあとも使い続けているとき
  const autoName = view.teamNameInput === "" ? view.teamName : undefined;
  return (
    <>
      <div className="team-name-field">
        <label htmlFor="team-name">チーム名</label>
        <input
          id="team-name"
          type="text"
          value={view.teamNameInput}
          onChange={(event) => session.setTeamName(event.target.value)}
          aria-invalid={Boolean(view.teamNameError)}
          aria-describedby="team-name-message"
          autoComplete="off"
          placeholder={autoName ?? `1〜${TEAM_NAME_MAX_LENGTH}文字`}
        />
        <p id="team-name-message" role="status">
          {view.teamNameError ??
            (autoName
              ? `空のままなら「${autoName}」を使う（全員が抜けると次の番号）`
              : `ランキングに使う名前（${TEAM_NAME_MAX_LENGTH}文字まで。空なら自動で付ける）`)}
        </p>
      </div>
      <fieldset className="input-field mode-field">
        <legend>モード</legend>
        {MODES.map((mode) => (
          <label key={mode} className="input-option">
            <input
              type="radio"
              name="mode"
              value={mode}
              checked={view.mode === mode}
              onChange={() => session.setMode(mode)}
            />
            <span>{MODE_LABELS[mode]}</span>
          </label>
        ))}
        <p>{MODE_DESCRIPTIONS[view.mode]}</p>
      </fieldset>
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
    </>
  );
}
