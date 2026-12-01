import { useSyncExternalStore } from "react";
import { screenGate } from "./gate.ts";
import { GateScreen } from "./GateScreen.tsx";
import type { ScreenSession } from "./session.ts";
import { SoloControls, SoloHud } from "./SoloControls.tsx";
import { SoloLobby, SoloResult } from "./SoloPanels.tsx";
import type { SoloDemoResult, SoloRankingLayout } from "./soloPad.ts";
import { SoundSettings } from "./SoundSettings.tsx";
import "./screen.css";
import "./solo.css";

export function SoloApp({
  session,
  demoResult,
  rankingLayout,
}: {
  session: ScreenSession;
  demoResult: SoloDemoResult;
  rankingLayout: SoloRankingLayout;
}) {
  const view = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { flow } = view;
  const gate = screenGate(view);
  if (gate) {
    return (
      <GateScreen
        gate={gate}
        onStart={() => session.begin()}
        settings={
          <div className="solo-card solo-sound">
            <SoundSettings session={session} view={view} />
          </div>
        }
      />
    );
  }
  if (flow.kind === "lobby")
    return <SoloLobby session={session} view={view} layout={rankingLayout} />;
  if (flow.kind === "result")
    return (
      <SoloResult session={session} view={view} result={flow.result} demoResult={demoResult} />
    );
  return (
    <>
      {flow.kind === "countdown" && (
        <div className="overlay countdown" aria-live="assertive">
          <span className="countdown-number" key={flow.step.label}>
            {flow.step.label || "\u00a0"}
          </span>
        </div>
      )}
      {view.startLabel !== undefined && (
        <div className="overlay countdown" aria-live="assertive">
          <span className="countdown-number countdown-start">{view.startLabel}</span>
        </div>
      )}
      {flow.kind === "finish" && (
        <div className="overlay countdown" aria-live="assertive">
          <span className="finish-label">FINISH</span>
        </div>
      )}
      <SoloHud session={session} />
      <SoloControls session={session} view={view} finished={flow.kind === "finish"} />
    </>
  );
}
