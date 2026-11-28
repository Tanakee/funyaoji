import { JOINTS, type Joint, type PlayResult } from "../shared/messages.ts";
import { UncleHead } from "../shared/uncle-figure/UncleFigure.tsx";
import { JointBand } from "./JointBand.tsx";
import { resultSpeech } from "./result-speech.ts";

const OUTCOME_LABELS: Record<PlayResult["outcome"], string> = {
  goal: "ゴール！",
  fell: "転倒",
  sat: "座り込み",
  disconnected: "切断",
};

export function Result({
  joint,
  result,
  count,
  leaving,
  onLeave,
  onRetry,
}: {
  joint: Joint;
  result: PlayResult;
  count: number;
  leaving: boolean;
  onLeave: () => void;
  onRetry: () => void;
}) {
  const goal = result.outcome === "goal";
  const line = resultSpeech(result);
  const disabled = count !== JOINTS.length;
  return (
    <>
      <JointBand joint={joint} />
      <section className="result phone-content">
        <div className="result-figure">
          <UncleHead
            className="result-head"
            face={
              result.outcome === "disconnected"
                ? "normal"
                : result.outcome === "sat"
                  ? "fell"
                  : result.outcome
            }
          />
          {line && <p className="result-speech">{line}</p>}
        </div>
        <h1 className="result-outcome">{OUTCOME_LABELS[result.outcome]}</h1>
        <p className="result-value">
          {goal ? (result.timeMs / 1000).toFixed(2) : result.distanceM.toFixed(1)}
          <span>{goal ? "秒" : "m"}</span>
        </p>
        <div className="retry-actions">
          <button
            type="button"
            className="phone-button retry-button"
            disabled={disabled || leaving}
            onClick={onRetry}
          >
            もう一度
          </button>
          {disabled ? <p className="retry-hint">4人そろうと押せます</p> : null}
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
    </>
  );
}
