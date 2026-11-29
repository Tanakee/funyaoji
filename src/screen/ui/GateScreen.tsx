// 「はじめる」の画面（S1）・待つ型・お知らせ型（docs/screens.md）
import { useState, type ReactNode } from "react";
import { UncleFigure } from "../../shared/uncle-figure/UncleFigure.tsx";
import type { ScreenGate } from "./gate.ts";

/** ボタンが沈むのが見えてから、次に進むまでの時間 */
const PRESS_MS = 150;

export function GateScreen({
  gate,
  onStart,
  settings,
}: {
  gate: ScreenGate;
  onStart: () => void;
  settings?: ReactNode;
}) {
  switch (gate.kind) {
    case "loading":
    case "start":
      return (
        <main className="overlay gate">
          <div className="gate-copy">
            <h1 className="gate-title gate-title--game">ふにゃおじ</h1>
            {gate.kind === "loading" ? (
              <p className="gate-text">読み込んでいます</p>
            ) : (
              <>
                <PressButton
                  onPress={() => {
                    // 全画面は、押した操作の中でしか頼めない。断られても先に進む
                    document.documentElement.requestFullscreen?.().catch(() => {});
                  }}
                  onDone={onStart}
                >
                  はじめる
                </PressButton>
                <p className="gate-text">押すと音が鳴り、全画面になります</p>
                {settings}
              </>
            )}
          </div>
          <div
            className="gate-figure gate-figure--start"
            {...(gate.kind === "loading" && {
              role: "progressbar",
              "aria-label": "読み込みの進み",
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": Math.round(gate.progress * 100),
            })}
          >
            <UncleFigure
              pose="hanging"
              rig="tied"
              tied={gate.kind === "loading" ? Math.floor(gate.progress * 4) : 4}
              enter={gate.kind === "loading"}
              swing={gate.kind === "start"}
            />
          </div>
        </main>
      );
    case "waiting":
      return (
        <main className="overlay gate gate--waiting" aria-live="polite">
          {/* 背景はすぐに塗り、中身だけを遅れて出す */}
          <div className="gate-delayed">
            <div className="gate-figure gate-figure--waiting">
              <UncleFigure pose="hanging" rig="tied" swing />
            </div>
            <div className="gate-copy">
              <h1 className="gate-title">{gate.title}</h1>
              <p className="gate-text">スマホを立てると、糸を引けます</p>
            </div>
          </div>
        </main>
      );
    case "notice":
      return (
        <main className="overlay gate gate--notice" role="alert">
          <div className="gate-figure gate-figure--notice">
            <UncleFigure pose="sitting" face="fell" rig="cut" />
          </div>
          <div className="gate-copy">
            <h1 className="gate-title">{gate.title}</h1>
            <p className="gate-text">{gate.reason}</p>
            {gate.next && <p className="gate-text">{gate.next}</p>}
            {gate.reload && (
              <PressButton onDone={() => location.reload()}>読み込み直す</PressButton>
            )}
          </div>
        </main>
      );
  }
}

/** 押すとすぐ沈み、沈んだのが見えてから onDone を呼ぶ */
function PressButton({
  children,
  onPress,
  onDone,
}: {
  children: string;
  onPress?: () => void;
  onDone: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <button
      type="button"
      className="gate-button"
      data-pressed={pressed || undefined}
      onClick={() => {
        if (pressed) return;
        setPressed(true);
        onPress?.();
        setTimeout(onDone, PRESS_MS);
      }}
    >
      {children}
    </button>
  );
}
