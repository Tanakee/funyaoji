import { useEffect, useRef, useState } from "react";
import { fetchRankings } from "../../net/api.ts";
import type { RankingEntry, RankingPeriod } from "../../shared/api.ts";
import { JOINTS, type InputMethod, type Mode } from "../../shared/messages.ts";
import { isFull } from "./flow.ts";
import {
  canChoose,
  COURSE_LABELS,
  COURSES,
  courseOf,
  isExtraCourse,
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  difficultyOf,
} from "./program.ts";
import { RankingPeriodTabs } from "./RankingPeriodTabs.tsx";
import { QrCode } from "./QrCode.tsx";
import { canOperate, type ScreenSession, type ScreenView } from "./session.ts";

/** 操作方法の呼び名（docs/game.md の「操作方法」） */
export const INPUT_LABELS: Record<InputMethod, string> = { tilt: "傾き", camera: "カメラ" };

/**
 * ロビーの組み立て（docs/screens.md の S2・S3）。本人が見比べて選ぶまで、?lobby=b で B に切り替える。
 * A は、0人のときタイトルを上の中央に大きく出し、参加中は人数とスタートを右の列に置く。
 * B は、タイトルを左の列の QR の上に置き、参加中は人数とスタートを下の帯に置く
 */
export type LobbyLayout = "a" | "b";

export function parseLobbyLayout(search: string): LobbyLayout {
  return new URLSearchParams(search).get("lobby") === "b" ? "b" : "a";
}

const lobbyLayout = parseLobbyLayout(location.search);

/**
 * 運営は、クリックのあと Space で開始する。ボタンにフォーカスが残ると Space がそのボタンを押し直すので、
 * クリックではフォーカスを移さない（OperatorControls と同じ）
 */
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

export function Lobby({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const { room, joints } = view;
  const empty = joints.length === 0;
  return (
    <main className={`overlay lobby lobby--${empty ? "empty" : "joined"} lobby--${lobbyLayout}`}>
      <h1 className="lobby-title">ふにゃおじ</h1>
      {empty && <p className="lobby-lead">4人のスマホが糸になる</p>}
      {room.status === "ready" && <Join roomCode={room.roomCode} empty={empty} />}
      <EventBoard session={session} view={view} />
      {view.debug.enabled && (
        <button
          type="button"
          className="debug-button debug-button--start lobby-debug-start"
          disabled={!canOperate(view)}
          onClick={() => session.startDebug()}
        >
          デバッグ開始（Enter）
        </button>
      )}
      {empty ? (
        <LobbyRanking
          mode={view.mode}
          input={view.input}
          period={view.rankingPeriod}
          session={session}
        />
      ) : (
        <>
          <TeamCard session={session} view={view} />
          <StartBlock session={session} view={view} />
        </>
      )}
    </main>
  );
}

function Join({ roomCode, empty }: { roomCode: string; empty: boolean }) {
  const url = new URL("/play", location.href);
  url.searchParams.set("room", roomCode);
  return (
    <section className="lobby-join" aria-label="参加の方法">
      <QrCode text={url.href} />
      <p className="lobby-code" data-room-code={roomCode}>
        <span>ルームコード</span>
        <strong>{roomCode}</strong>
      </p>
      {/* QR を読めない人は、トップのページでルームコードを入れる */}
      <p className="lobby-host">{location.host}</p>
      {empty && <p className="lobby-join-lead">スマホで QR を読もう</p>}
    </section>
  );
}

/**
 * 右上の「本日の種目」の札。運動会のプログラムのように種目を並べ、選んでいる種目に「出」の判子を押す。
 * 運動会の種目のあとに、線で区切って「番外」の駆け込み乗車を置く。
 * 種目の下に「おじさん」の段を置き、難しさを選ぶ。障害物競走と駆け込み乗車では、もっとふにゃふにゃを薄くして選べなくする。
 * 札の下に、変えるキーを小さく出す（session.ts の PROGRAM_KEYS）
 */
export function EventBoard({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const course = courseOf(view.mode);
  const difficulty = difficultyOf(view.mode);
  return (
    <section className="event-board" aria-labelledby="event-board-title">
      <div className="event-board-card">
        <h2 id="event-board-title" className="event-board-title">
          本日の種目
          {view.input === "camera" && <small>{INPUT_LABELS.camera}</small>}
        </h2>
        <ol className="event-board-rows" role="radiogroup" aria-labelledby="event-board-title">
          {COURSES.map((item) => {
            const label = COURSE_LABELS[item];
            const selected = course === item;
            return (
              <li key={item} className={isExtraCourse(item) ? "event-board-extra" : undefined}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`event-row${selected ? " event-row--selected" : ""}`}
                  onMouseDown={keepFocus}
                  onClick={() => session.setCourse(item)}
                >
                  <span className="event-order">{label.order}</span>
                  <span className="event-name">{label.name}</span>
                  {selected && (
                    <span className="event-stamp" aria-hidden="true">
                      出
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="difficulty">
          <h3 id="difficulty-title" className="difficulty-title">
            おじさん
          </h3>
          <div className="difficulty-options" role="radiogroup" aria-labelledby="difficulty-title">
            {DIFFICULTIES.map((item) => {
              const label = DIFFICULTY_LABELS[item];
              const selected = difficulty === item;
              return (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`difficulty-option${selected ? " difficulty-option--selected" : ""}`}
                  disabled={!canChoose(course, item)}
                  onMouseDown={keepFocus}
                  onClick={() => session.setDifficulty(item)}
                >
                  <span className="difficulty-name">{label.name}</span>
                  <small>
                    {canChoose(course, item) ? label.note : `${COURSE_LABELS[course].name}には無い`}
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <p className="event-board-keys" aria-hidden="true">
        <kbd>↑</kbd>
        <kbd>↓</kbd>
        種目
        <kbd>←</kbd>
        <kbd>→</kbd>
        おじさん
      </p>
    </section>
  );
}

/**
 * 0人のときだけ、ランキングの上位3件を出す。読めなかったときも期間のボタンは残し、ほかの期間に切り替えられるようにする。
 * 期間を変えても作り直さない（キーボードで押したボタンのフォーカスを外さない）
 */
function LobbyRanking({
  mode,
  input,
  period,
  session,
}: {
  mode: Mode;
  input: InputMethod;
  period: RankingPeriod;
  session: ScreenSession;
}) {
  const [loaded, setLoaded] = useState<{ key: string; rankings: RankingEntry[] | null }>();
  const key = `${mode}:${input}:${period}`;
  useEffect(() => {
    const controller = new AbortController();
    const setRankings = (rankings: RankingEntry[] | null) => setLoaded({ key, rankings });
    void fetchRankings(mode, input, period, controller.signal).then(
      (entries) => {
        if (!controller.signal.aborted) setRankings(entries.slice(0, 3));
      },
      () => {
        if (!controller.signal.aborted) setRankings(null);
      },
    );
    return () => controller.abort();
  }, [key, mode, input, period]);
  // 前の期間の上位を、次の期間のものとして出さない
  const rankings = loaded?.key === key ? loaded.rankings : undefined;
  return (
    <section className="lobby-ranking" aria-labelledby="lobby-ranking-title">
      <div className="lobby-ranking-heading">
        <h2 id="lobby-ranking-title" className="lobby-ranking-title">
          ランキング
        </h2>
        <RankingPeriodTabs session={session} period={period} showKeys />
      </div>
      {rankings?.length === 0 && <p className="result-board-note">まだ記録がありません</p>}
      {rankings === null && <p className="result-board-note">記録を読めませんでした</p>}
      <ol>
        {rankings?.map((entry) => (
          <li key={`${entry.rank}-${entry.createdAt}`}>
            <span className="lobby-ranking-rank">{entry.rank}</span>
            <span className="lobby-ranking-name">{entry.teamName}</span>
            <span className="lobby-ranking-time">{(entry.timeMs / 1000).toFixed(2)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * 「出場チーム」の札。ふだんは名前を出すだけにし、クリックでその場に入力欄を開く。
 * Enter か欄の外のクリックで、打った名前で閉じる。Esc は打った名前を取りやめて閉じる（ScreenSession.endTeamNameEdit）。
 * 日本語入力の変換を確定・取り消す Enter と Esc では閉じない
 */
function TeamCard({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const editing = view.teamNameEditing;
  const input = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    input.current?.focus();
    input.current?.select();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !card.current?.contains(event.target))
        session.endTeamNameEdit("commit");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [editing, session]);
  const error = view.teamNameError;
  // 不正な名前の理由は「出場チーム」の代わりに出し、札の高さを変えない（下のスタートに重ならないように）
  const label = (
    <span id="team-name-message" className="team-card-label" aria-live="polite">
      {error ?? "出場チーム"}
    </span>
  );
  return (
    <div
      ref={card}
      className={`team-card${error ? " team-card--error" : ""}`}
      // 開いている札の中（余白や理由の文）をクリックしても、入力欄からフォーカスを外さない
      onMouseDown={(event) => {
        if (editing && event.target !== input.current) event.preventDefault();
      }}
    >
      {editing ? (
        <label className="team-card-edit">
          {label}
          <input
            ref={input}
            id="team-name"
            type="text"
            value={view.teamNameInput}
            onChange={(event) => session.setTeamName(event.target.value)}
            onKeyDown={(event) => {
              // 日本語入力の変換を確定・取り消すキーでは閉じない
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") session.endTeamNameEdit("cancel");
              else if (event.key === "Enter" && error === undefined)
                session.endTeamNameEdit("commit");
            }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "team-name-message" : undefined}
            autoComplete="off"
            placeholder={session.displayTeamName()}
          />
        </label>
      ) : (
        <button
          type="button"
          className="team-card-show"
          aria-label="出場チームの名前を変える"
          onMouseDown={keepFocus}
          onClick={() => session.beginTeamNameEdit()}
        >
          {label}
          <strong className="team-card-name">
            {error ? view.teamNameInput : session.displayTeamName()}
          </strong>
        </button>
      )}
    </div>
  );
}

/** 残りの人数と「スタート」。4人そろうと、スタートが押せる見た目になる。Space でも始まる */
function StartBlock({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const full = isFull(view.joints);
  const ready = full && view.teamNameError === undefined;
  const missing = JOINTS.length - view.joints.length;
  return (
    <section className={`lobby-start${ready ? " lobby-start--ready" : ""}`} aria-live="polite">
      <p className="lobby-remaining">
        {full ? (
          ready ? (
            "スタートを押そう"
          ) : (
            "チーム名を直そう"
          )
        ) : (
          <>
            あと<strong>{missing}</strong>人
          </>
        )}
      </p>
      <button
        type="button"
        className="lobby-start-button"
        disabled={!ready || !canOperate(view)}
        onMouseDown={keepFocus}
        onClick={() => session.start()}
      >
        スタート
        <kbd>Space</kbd>
      </button>
    </section>
  );
}
