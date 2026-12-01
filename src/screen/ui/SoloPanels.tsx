import type { ReactNode } from "react";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import type { Mode, PlayResult } from "../../shared/messages.ts";
import { UncleFigure } from "../../shared/uncle-figure/UncleFigure.tsx";
import { formatTime } from "../game/format.ts";
import { KEYBOARD_KEYS } from "../game/keyboard.ts";
import { EventBoard } from "./Lobby.tsx";
import { Certificate, Record } from "./ResultScreen.tsx";
import { theoryTimeMs } from "./resultRows.ts";
import type { ScreenSession, ScreenView } from "./session.ts";
import { ShareLink } from "./ShareButton.tsx";
import { readSoloBest, soloBestOf, type SoloBest } from "./soloBest.ts";
import { PHONE_LAYOUT_QUERY, TOUCH_QUERY, useMediaQuery, type SoloDemoResult } from "./soloPad.ts";

function formatBest(best: SoloBest | undefined): string {
  if (!best) return "まだありません";
  return best.kind === "goal"
    ? `${formatTime(best.timeMs)} 秒`
    : `${Math.max(0, best.distanceM).toFixed(2)} m`;
}

function SoloScores({
  mode,
  best,
  result,
  record,
  demo,
  children,
}: {
  mode: Mode;
  best: SoloBest | undefined;
  result?: PlayResult;
  record?: ScreenView["soloRecord"];
  demo?: ScreenView["soloDemo"];
  /** AI の記録の横に添えるもの（ロビーの「影と走る」の札） */
  children?: ReactNode;
}) {
  const ai = demo ? undefined : theoryTimeMs(mode);
  const difference =
    result?.outcome === "goal" && ai !== undefined ? result.timeMs - ai : undefined;

  return (
    <section className="solo-card solo-scores">
      {result && <h2>記録</h2>}
      <dl>
        {result && (
          <div>
            <dt>{demo ? "見本（AI）" : "今回"}</dt>
            <dd>{formatBest(soloBestOf(result))}</dd>
          </div>
        )}
        <div>
          <dt>自己ベスト</dt>
          <dd>
            {formatBest(best)}
            {record?.isNew && <strong className="solo-new-record">新記録！</strong>}
          </dd>
        </div>
        {ai !== undefined && (
          <div>
            <dt>AI の記録（参考）</dt>
            <dd>
              {formatTime(ai)} 秒{children}
            </dd>
          </div>
        )}
      </dl>
      {difference !== undefined && (
        <p>
          {difference < 0
            ? "AI に勝った"
            : difference === 0
              ? "AI と同タイム"
              : `AI まで あと ${formatTime(difference)} 秒`}
        </p>
      )}
      {demo && <p>見本の走りは記録しません</p>}
      {record?.ghost && <p>AI の影と走った走りは記録しません</p>}
      {demo && (demo.exhausted || result?.outcome !== "goal" || result.timeMs !== demo.timeMs) && (
        <p>見本が記録どおりに走れませんでした（記録 {formatTime(demo.timeMs)} 秒）</p>
      )}
      {record?.storage === "unavailable" && <p>このブラウザでは記録を残せません</p>}
    </section>
  );
}

/**
 * ロビーの「AI の影と走る」の札。AI の記録の横に置き、入れると次の走りから自分のおじさんの奥を AI の影が走る。
 * 押してもフォーカスを取らない（Space は「はじめる」に使う）
 */
function GhostToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      className="solo-ghost-toggle"
      aria-checked={on}
      aria-label="AI の影と走る"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChange(!on)}
    >
      影と走る
    </button>
  );
}

/** スマホの「あそびかた」の説明。| の所（文節の切れ目）でだけ折り返す（solo.css の word-break: keep-all） */
const PAD_GUIDE_TEXT = "プレイ中に出る札。|押している間だけ、|糸を引く";

/**
 * スマホの「あそびかた」。キーの字は出さず、プレイ中の下の4つの札と同じ並び・色で、部位の名前の帯と動き方を並べる
 */
function PadGuide({ letters }: { letters: boolean }) {
  return (
    <section className="solo-card solo-guide solo-guide-pad">
      <h2>あそびかた</h2>
      <p>
        {PAD_GUIDE_TEXT.split("|").flatMap((phrase, index) =>
          index === 0 ? [phrase] : [<wbr key={index} />, phrase],
        )}
      </p>
      <ul>
        {SEATS.map((joint) => {
          const { name, color, textOnColor } = JOINT_DISPLAY[joint];
          return (
            <li key={joint}>
              <span style={{ backgroundColor: color, color: textOnColor }}>
                {name}
                {letters && <kbd>{KEYBOARD_KEYS[joint].label}</kbd>}
              </span>
              <small>{joint.endsWith("Hip") ? "前に振る" : "曲げる"}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SoloLobby({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const { best } = readSoloBest(() => localStorage, view.mode);
  const phone = useMediaQuery(PHONE_LAYOUT_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  return (
    <main className="overlay solo-lobby">
      <header className="solo-heading">
        <h1>ふにゃおじ</h1>
        <p>ひとりで遊ぶ</p>
      </header>
      <div className="solo-program">
        <EventBoard session={session} view={view} />
        <SoloScores mode={view.mode} best={best}>
          {session.hasGhost(view.mode) && (
            <GhostToggle on={view.soloGhost ?? false} onChange={(on) => session.setSoloGhost(on)} />
          )}
        </SoloScores>
      </div>
      {phone ? (
        <PadGuide letters={!touch} />
      ) : (
        <section className="solo-card solo-guide">
          <h2>あそびかた</h2>
          <div className="solo-guide-body">
            <UncleFigure pose="standing" />
            <ul>
              {SEATS.map((joint) => {
                const { name, color, textOnColor } = JOINT_DISPLAY[joint];
                return (
                  <li key={joint}>
                    <kbd style={{ backgroundColor: color, color: textOnColor }}>
                      {KEYBOARD_KEYS[joint].label}
                    </kbd>
                    <span>
                      {name}
                      <small>{joint.endsWith("Hip") ? "押すと前に振る" : "押すと曲げる"}</small>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <p>スマホやタブレットは、画面の下の左右の角のボタンを親指で押す</p>
        </section>
      )}
      <div className="solo-actions">
        <button
          type="button"
          className="lobby-start-button solo-primary"
          onClick={() => session.start()}
        >
          はじめる <kbd>Space</kbd>
        </button>
        {/* 記録の無い種目でも場所は空けておき、種目を変えたときにロビーの配置を動かさない */}
        {session.hasDemo(view.mode) ? (
          <button type="button" className="solo-button" onClick={() => session.watchDemo()}>
            見本を見る
          </button>
        ) : (
          <span className="solo-button solo-demo-slot" aria-hidden="true">
            見本を見る
          </span>
        )}
        {/* 縦向きの低い画面では、AI の記録の横に入らないので、ここに出す（solo.css） */}
        {session.hasGhost(view.mode) && (
          <GhostToggle on={view.soloGhost ?? false} onChange={(on) => session.setSoloGhost(on)} />
        )}
        <p className="solo-rotate-hint">スマホを横向きにすると、大きく遊べます</p>
        <a href="/screen">みんなで遊ぶ（スクリーンを開く）</a>
      </div>
    </main>
  );
}

const RESULT_HEADINGS = { fell: "転んだ！", sat: "座り込み", disconnected: "接続が切れました" };

export function SoloResult({
  session,
  view,
  result,
  demoResult,
}: {
  session: ScreenSession;
  view: ScreenView;
  result: PlayResult;
  demoResult: SoloDemoResult;
}) {
  const { soloDemo } = view;
  // 見本の走りは自分の記録ではないので、投稿のボタンを出さない
  const rank =
    view.ranking.status === "ready" && result.outcome === "goal"
      ? view.ranking.entry?.rank
      : undefined;
  return (
    <main className="overlay solo-result">
      {result.outcome === "goal" ? (
        soloDemo && demoResult === "b" ? (
          <section className="result-record" aria-labelledby="result-title">
            <h1 id="result-title" className="result-title">
              見本の走り
            </h1>
            <p className="result-distance">
              {formatTime(result.timeMs)} <small>秒</small>
            </p>
          </section>
        ) : (
          <Certificate
            layout="b"
            timeMs={result.timeMs}
            teamName={soloDemo ? "AI" : undefined}
            rank={undefined}
            division={soloDemo ? "見本の走り" : undefined}
          />
        )
      ) : (
        <Record
          title={RESULT_HEADINGS[result.outcome]}
          speech={view.speech}
          distanceM={result.distanceM}
        />
      )}
      <SoloScores
        mode={view.mode}
        best={view.soloRecord?.best}
        result={result}
        record={view.soloRecord}
        demo={soloDemo}
      />
      <div className="solo-actions">
        <button
          type="button"
          className="lobby-start-button solo-primary"
          onClick={() => session.restart()}
        >
          {soloDemo ? "自分で走る" : "もう一度"} <kbd>Space</kbd>
        </button>
        {soloDemo && (
          <button type="button" className="solo-button" onClick={() => session.watchDemo()}>
            もう一度見る
          </button>
        )}
        <button type="button" className="solo-button" onClick={() => session.backToLobby()}>
          種目を変える <kbd>↑↓←→</kbd>
        </button>
        {result.outcome === "goal" && !soloDemo && (
          <ShareLink
            className="solo-button solo-share"
            input={{ place: "solo", mode: view.mode, timeMs: result.timeMs, rank }}
          />
        )}
      </div>
    </main>
  );
}
