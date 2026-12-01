import type { ReactNode } from "react";
import { RANKING_PERIOD_LABELS, type RankingPeriod } from "../../shared/api.ts";
import { JOINTS, type Mode, type PlayResult } from "../../shared/messages.ts";
import { GOAL_M } from "../game/index.ts";
import { parseResultLayout, type ResultLayout } from "../game/layout.ts";
import { isFull } from "./flow.ts";
import { INPUT_LABELS } from "./Lobby.tsx";
import { DIFFICULTY_LABELS, difficultyOf, MODE_LABELS } from "./program.ts";
import { QrCode } from "./QrCode.tsx";
import { RankingPeriodTabs } from "./RankingPeriodTabs.tsx";
import { rankingRows, theoryTimeMs, type RankingRow } from "./resultRows.ts";
import type { ScreenSession, ScreenView } from "./session.ts";
import { ShareDialogButton } from "./ShareButton.tsx";

const resultLayout = parseResultLayout(location.search);
/**
 * 自分の行が上位5件に入らないとき、前後2件と一緒に残す上位の件数。案 a は1位だけ、案 b は上位を出さない（`?board=b`）。
 * 欄の高さに、AI の記録・上位・前後の5件が収まる数にする
 */
const aroundTop = new URLSearchParams(location.search).get("board") === "b" ? 0 : 1;

/** 賞状の「賞状」の次の一言。もっとふにゃふにゃだけ、ロビーの札の「おじさん」の段の呼び名で「〜の部」と書く */
function divisionOf(mode: Mode): string | undefined {
  const difficulty = difficultyOf(mode);
  return difficulty === "normal" ? undefined : `${DIFFICULTY_LABELS[difficulty].name}の部`;
}

const HEADINGS: Record<Exclude<PlayResult["outcome"], "goal">, string> = {
  fell: "転んだ！",
  sat: "座り込み",
  // 狭い列では「接続が」で折り返す（CSS の keep-all で、ほかの所では折り返さない）
  disconnected: "接続が\u200b切れました",
};

/** 秒の数字を「14」「26」に分ける。賞状では「14秒26」と書く */
function splitSeconds(timeMs: number): [string, string] {
  const [whole, fraction] = (timeMs / 1000).toFixed(2).split(".");
  return [whole, fraction];
}

function formatSeconds(timeMs: number): string {
  return (timeMs / 1000).toFixed(2);
}

/** 後ろに下がったまま終わることもあるので、0 より小さい距離は 0 にする */
function formatDistance(distanceM: number): string {
  return Math.max(0, distanceM).toFixed(2);
}

export function ResultScreen({
  session,
  view,
  result,
}: {
  session: ScreenSession;
  view: ScreenView;
  result: PlayResult;
}) {
  const layout = resultLayout;
  const rank =
    result.outcome === "goal" && view.ranking.status === "ready"
      ? view.ranking.boards[view.rankingPeriod].entry?.rank
      : undefined;
  const seatOpen = !isFull(view.joints);
  const missing = JOINTS.length - view.joints.length;

  return (
    <main
      className={`overlay result-screen result-screen--${result.outcome} result-screen--${layout}`}
    >
      {result.outcome === "goal" ? (
        <Certificate
          layout={layout}
          teamName={view.teamName}
          timeMs={result.timeMs}
          rank={rank}
          period={view.rankingPeriod}
          division={divisionOf(view.mode)}
        />
      ) : (
        <Record
          title={HEADINGS[result.outcome]}
          speech={result.outcome === "disconnected" ? undefined : view.speech}
          distanceM={result.distanceM}
        />
      )}

      <Ranking session={session} view={view} />

      {view.room.status === "ready" && <Swap roomCode={view.room.roomCode} seatOpen={seatOpen} />}

      <p className="result-hint">
        {seatOpen ? (
          `あと${missing}人`
        ) : (
          <>
            <kbd>Space</kbd>でもう一度
          </>
        )}
        <button type="button" className="result-hint-lobby" onClick={() => session.backToLobby()}>
          <kbd>↑↓←→</kbd>種目を変える
        </button>
        {result.outcome === "goal" && (
          <ShareDialogButton
            input={{
              place: "screen",
              mode: view.mode,
              timeMs: result.timeMs,
              rank,
              period: view.rankingPeriod,
            }}
          />
        )}
      </p>
      {view.debug.enabled && (
        <button
          type="button"
          className="debug-button debug-button--start"
          onClick={() => session.restart()}
        >
          もう一度
        </button>
      )}
    </main>
  );
}

/** ゴールの賞状。タイムを主役にし、ランキングに載った順位を判子で押す */
export function Certificate({
  layout,
  teamName,
  timeMs,
  rank,
  period = "all",
  division,
}: {
  layout: ResultLayout;
  teamName: string | undefined;
  timeMs: number;
  rank: number | undefined;
  period?: RankingPeriod;
  division: string | undefined;
}) {
  const [whole, fraction] = splitSeconds(timeMs);
  const label = period === "all" ? undefined : RANKING_PERIOD_LABELS[period];
  const stamp = rank !== undefined && (
    <span className="result-stamp" aria-label={`${label ? `${label} ` : ""}${rank}位`}>
      {label && <span className="result-stamp-period">{label}</span>}
      <span className={rank >= 100 ? "result-stamp-rank--long" : undefined}>
        {rank}
        <small>位</small>
      </span>
    </span>
  );
  if (layout === "a") {
    return (
      <section className="certificate certificate--vertical" aria-labelledby="result-title">
        <h1 id="result-title" className="certificate-title">
          賞状
        </h1>
        {division && <p className="certificate-division">{division}</p>}
        {teamName && (
          <p className="certificate-team">
            {teamName}
            <span>殿</span>
          </p>
        )}
        <p className="certificate-line">
          <Tcy>{String(GOAL_M)}</Tcy>メートルを
        </p>
        <p className="certificate-time" aria-label={`${whole}.${fraction}秒`}>
          <Tcy>{whole}</Tcy>
          <small>秒</small>
          <Tcy>{fraction}</Tcy>
        </p>
        <p className="certificate-line">で走りぬきました</p>
        {stamp}
      </section>
    );
  }
  return (
    <section className="certificate certificate--banner" aria-labelledby="result-title">
      <p className="certificate-head">
        <span id="result-title" className="certificate-title" role="heading" aria-level={1}>
          賞状
        </span>
        {division && <span className="certificate-division">{division}</span>}
        {teamName && (
          <span className="certificate-team">
            {teamName}
            <span>殿</span>
          </span>
        )}
      </p>
      <p className="certificate-body">
        <span className="certificate-line">{GOAL_M}m を</span>
        <span className="certificate-time">
          {whole}.{fraction}
          <small>秒</small>
        </span>
        <span className="certificate-line">で走りぬきました</span>
      </p>
      {stamp}
    </section>
  );
}

/** 縦書きの中で、2桁の数字を横に並べて1字に収める */
function Tcy({ children }: { children: ReactNode }) {
  return <span className="tcy">{children}</span>;
}

/** 転倒・座り込み・切断。見出しと、おじさんのセリフと、進んだ距離 */
export function Record({
  title,
  speech,
  distanceM,
}: {
  title: string;
  speech: string | undefined;
  distanceM: number;
}) {
  return (
    <section className="result-record" aria-labelledby="result-title">
      <h1 id="result-title" className="result-title">
        {title}
      </h1>
      {speech && <p className="result-speech">「{speech.replace(/\n/g, "")}」</p>}
      <p className="result-distance">
        {formatDistance(distanceM)}
        <small>m</small>
      </p>
    </section>
  );
}

function Ranking({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const { ranking, rankingPeriod } = view;
  const board = ranking.status === "ready" ? ranking.boards[rankingPeriod] : undefined;
  const rows =
    board && (board.rankings.length || board.entry)
      ? rankingRows({ ...board, aiTimeMs: theoryTimeMs(view.mode), aroundTop })
      : [];
  return (
    <section
      className={`result-board${rows.some((row) => row.kind === "gap") ? " result-board--around" : ""}`}
      aria-labelledby="result-board-title"
    >
      <h2 id="result-board-title" className="result-board-title">
        ランキング
        <small>
          {MODE_LABELS[view.mode]}・{INPUT_LABELS[view.input]}
        </small>
      </h2>
      <RankingPeriodTabs session={session} period={rankingPeriod} showKeys />
      {board && rows.length === 0 && <p className="result-board-note">まだ記録がありません</p>}
      {ranking.status === "loading" && <p className="result-board-note">記録を集計中…</p>}
      {ranking.status === "failed" && <p className="result-board-note">記録を読めませんでした</p>}
      {ranking.status === "ready" && rows.length > 0 && (
        <ol className="result-board-rows">
          {rows.map((row, index) => (
            <RankingLine key={index} row={row} />
          ))}
        </ol>
      )}
    </section>
  );
}

export function RankingLine({ row }: { row: RankingRow }) {
  if (row.kind === "gap") {
    return (
      <li className="board-row board-row--gap" aria-hidden="true">
        ⋮
      </li>
    );
  }
  if (row.kind === "ai") {
    return (
      <li className="board-row board-row--ai">
        {/* 人の順位には数えない */}
        <span className="board-rank">参考</span>
        <span className="board-name">AI の記録</span>
        <span className="board-time">{formatSeconds(row.timeMs)}</span>
      </li>
    );
  }
  return (
    <li className={`board-row${row.current ? " board-row--current" : ""}`}>
      <span className="board-rank">{row.rank}</span>
      <span className="board-name">{row.teamName}</span>
      <span className="board-time">{formatSeconds(row.timeMs)}</span>
    </li>
  );
}

/** 交代する人のための QR とルームコード。空いた席があるときは目立たせる */
function Swap({ roomCode, seatOpen }: { roomCode: string; seatOpen: boolean }) {
  const url = new URL("/play", location.href);
  url.searchParams.set("room", roomCode);
  return (
    <aside className={`result-swap${seatOpen ? " result-swap--open" : ""}`}>
      <QrCode text={url.href} />
      <div className="result-swap-text">
        <p>{seatOpen ? "空いた席は QR から入ろう" : "交代する人は QR を読もう"}</p>
        <strong className="result-swap-code">{roomCode}</strong>
      </div>
    </aside>
  );
}
