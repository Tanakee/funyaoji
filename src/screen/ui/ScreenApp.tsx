import { useSyncExternalStore } from "react";
import { COUNTDOWN_GUIDANCE } from "../../shared/countdown.ts";
import { DebugControls } from "./DebugControls.tsx";
import { parseGateLayout, screenGate } from "./gate.ts";
import { GateScreen } from "./GateScreen.tsx";
import { Heckles } from "./Heckles.tsx";
import { HowTo } from "./HowTo.tsx";
import { RestartHint } from "./Hud.tsx";
import { Lobby } from "./Lobby.tsx";
import { OperatorControls } from "./OperatorControls.tsx";
import { OpsOverlay } from "./OpsOverlay.tsx";
import { ResultScreen } from "./ResultScreen.tsx";
import type { ScreenSession } from "./session.ts";
import { StartSettings } from "./StartSettings.tsx";
import "./screen.css";

const gateLayout = parseGateLayout(location.search);

/**
 * スクリーンの UI。ゲームの Canvas は #stage に React の外で置いてあり、ここは、その上に重ねる画面を出す。
 * ロビーと結果でも Canvas のおじさんと地面を見せる。縦向きのスマホで ?debug を開いたときは背景を塗る
 */
export function ScreenApp({ session }: { session: ScreenSession }) {
  const view = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { flow } = view;
  const gate = screenGate(view);
  return (
    <>
      {gate ? (
        <GateScreen
          gate={gate}
          onStart={() => session.begin()}
          settings={
            gateLayout === "a" ? <StartSettings session={session} view={view} /> : undefined
          }
        />
      ) : (
        <>
          {flow.kind === "lobby" && <Lobby session={session} view={view} />}
          {flow.kind === "howto" && <HowTo view={view} ready={flow.ready} />}
          {flow.kind === "countdown" && (
            // key で、数字が変わるたびにアニメーションをやり直す
            <div className="overlay countdown" aria-live="assertive">
              {/* 最初の表示の前（遅いスマホに届くのを待つあいだ）は、空白で高さだけを取る */}
              <span className="countdown-number" key={flow.step.label}>
                {flow.step.label || "\u00a0"}
              </span>
              <p className="countdown-guidance">{COUNTDOWN_GUIDANCE}</p>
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
          <Heckles heckles={view.heckles} />
          <RestartHint view={view} />
          <DebugControls session={session} view={view} />
          {flow.kind === "result" && (
            <ResultScreen session={session} view={view} result={flow.result} />
          )}
        </>
      )}
      <OperatorControls session={session} view={view} gateLayout={gateLayout} />
      {view.opsOpen && <OpsOverlay session={session} view={view} />}
    </>
  );
}
