import { useCallback, useEffect, useReducer, useRef } from "react";
import { RoomCodeEntry } from "./RoomCodeEntry.tsx";
import { Countdown } from "./Countdown.tsx";
import { Entry } from "./Entry.tsx";
import { HowTo } from "./HowTo.tsx";
import { JointBand } from "./JointBand.tsx";
import { Lobby } from "./Lobby.tsx";
import { initialState, isHowtoReady, reduce, type PhoneState } from "./model.ts";
import { Playing } from "./Playing.tsx";
import { Reconnecting } from "./Reconnecting.tsx";
import { Result } from "./Result.tsx";
import type { HeckleStamp } from "../shared/heckle.ts";
import { startSession } from "./session.ts";
import { Spectating } from "./Spectating.tsx";
import { Notice, Waiting } from "./templates.tsx";
import { requestTiltPermission, waitForTilt } from "./tilt.ts";
import { WaitingForSeat } from "./WaitingForSeat.tsx";

interface NoticeText {
  title: string;
  reason: string;
  next?: string;
}

const NO_ROOM: NoticeText = {
  title: "ルームが見つかりません",
  reason: "このルームは、もう閉じたようです。",
  next: "スクリーンのQRをもう一度読み取ってください。",
};

const PERMISSION_DENIED: NoticeText = {
  title: "スマホの傾きを使えません",
  reason: "傾きの読み取りが許可されませんでした。",
  next: "ブラウザを開き直して、傾きを許可してください。",
};

const UNSUPPORTED: NoticeText = {
  title: "この端末では遊べません",
  reason: "傾きを読み取れない端末です。",
  next: "ほかのスマホで、スクリーンのQRを読み取ってください。",
};

const CLOSED: Record<"replaced" | "lost", NoticeText> = {
  // 置き換えられて閉じるのは、前から開いていたタブ。遊べるのは、あとから開いたタブ
  replaced: { title: "別のタブで開いています", reason: "あとから開いたタブで遊んでください。" },
  lost: {
    title: "接続が切れました",
    reason: "もう一度遊ぶときは、スクリーンのQRを読み取ってください。",
  },
};

export function PhoneApp({ room }: { room: string | undefined }) {
  const [state, dispatch] = useReducer(reduce, room, initialState);
  const session = useRef<ReturnType<typeof startSession> | undefined>(undefined);

  // ページを閉じるとき（と開発中の再読み込み）に、接続を閉じる
  useEffect(() => () => session.current?.stop(), []);

  // スクリーンが選んだ操作方法で読む。参加していないあいだ（つなぎ直し中も）は、いまの読み方を続ける
  const input = state.kind === "joined" ? state.input : undefined;
  useEffect(() => {
    if (input !== undefined) session.current?.setInput(input);
  }, [input]);

  const start = useCallback(() => {
    session.current?.send({ type: "start" });
  }, []);
  const setTeamName = useCallback((name: string) => {
    session.current?.send({ type: "set-team-name", name });
  }, []);
  const retry = useCallback(() => {
    session.current?.send({ type: "retry" });
  }, []);
  const ready = useCallback(() => {
    dispatch({ type: "tap-ready" });
    session.current?.send({ type: "ready" });
  }, []);
  const cancelWait = useCallback(() => {
    // stop() が接続終了を通知する前に、参加前の画面に戻す
    dispatch({ type: "cancel-wait" });
    session.current?.withdraw();
    session.current = undefined;
  }, []);

  const heckle = useCallback((stamp: HeckleStamp) => session.current?.heckle(stamp) ?? false, []);
  const throwBall = useCallback(() => session.current?.throwBall() ?? false, []);
  const spectate = useCallback(() => {
    dispatch({ type: "tap-spectate" });
    session.current?.spectate();
  }, []);
  const joinQueue = async () => {
    dispatch({ type: "tap-join-queue" });
    // 席に入ったら傾きで動かすので、参加するときと同じく、タップの中で許可を求め、傾きが届くかを確かめる
    const granted = await requestTiltPermission();
    const supported = granted && (await waitForTilt());
    if (!supported) {
      dispatch({ type: "queue-blocked", reason: granted ? "unsupported" : "permission-denied" });
      session.current?.withdraw();
      session.current = undefined;
      return;
    }
    session.current?.joinQueue();
  };

  const watch = () => {
    if (room === undefined) return;
    dispatch({ type: "tap-watch" });
    session.current?.stop();
    session.current = startSession(room, dispatch, { spectator: true });
  };

  const onLeave = useCallback(() => {
    dispatch({ type: "tap-leave" });
    session.current?.leave();
  }, []);

  const join = async () => {
    if (room === undefined) return;
    dispatch({ type: "tap-join" });
    // iOS は、タップの中で許可を求める。await より前に呼ぶ
    const granted = await requestTiltPermission();
    dispatch({ type: "permission", granted });
    if (!granted) return;
    // 傾きを読み取れない端末は、ルームにつながない。つなぐと席を1つ取ってしまう
    const supported = await waitForTilt();
    dispatch({ type: "tilt-check", supported });
    if (!supported) return;
    session.current?.stop();
    session.current = startSession(room, dispatch);
  };

  return (
    <main className="app">
      {state.kind !== "joined" && !(state.kind === "ended" && state.reason === "left") ? (
        <header className="top">
          <span className="brand">ふにゃおじ</span>
          {room !== undefined ? <span className="room">ルームコード {room}</span> : null}
        </header>
      ) : null}
      <Body
        state={state}
        room={room}
        onJoin={join}
        onWatch={watch}
        onSpectate={spectate}
        onHeckle={heckle}
        onThrow={throwBall}
        onJoinQueue={joinQueue}
        onStart={start}
        onSetTeamName={setTeamName}
        onRetry={retry}
        onReady={ready}
        onCancelWait={cancelWait}
        onLeave={onLeave}
      />
    </main>
  );
}

function Body({
  state,
  room,
  onJoin,
  onWatch,
  onSpectate,
  onHeckle,
  onThrow,
  onJoinQueue,
  onStart,
  onSetTeamName,
  onRetry,
  onReady,
  onCancelWait,
  onLeave,
}: {
  state: PhoneState;
  room: string | undefined;
  onJoin: () => void;
  onWatch: () => void;
  onSpectate: () => void;
  onHeckle: (stamp: HeckleStamp) => boolean;
  onThrow: () => boolean;
  onJoinQueue: () => void;
  onStart: () => void;
  onSetTeamName: (name: string) => void;
  onRetry: () => void;
  onReady: () => void;
  onCancelWait: () => void;
  onLeave: () => void;
}) {
  switch (state.kind) {
    case "invalid-room":
      return <RoomCodeEntry />;
    case "rejected":
      return (
        <Notice {...NO_ROOM}>
          <a className="phone-button room-reenter" href="/play">
            ルームコードを入れ直す
          </a>
        </Notice>
      );
    case "ready":
    case "asking-permission":
      return (
        <Entry
          askingPermission={state.kind === "asking-permission"}
          onJoin={onJoin}
          onWatch={onWatch}
        />
      );
    case "permission-denied":
      // iOS は、ブラウザを開き直すまで許可の画面を出さない。開き直し方を知らない人が多いので、手順も出す
      return (
        <Notice {...PERMISSION_DENIED}>
          <ol className="steps">
            <li>画面の下から上にスワイプして、少し止める</li>
            <li>ブラウザを上にスワイプして終了する</li>
            <li>QR コードを読み取り直し、「参加する」→「許可」を押す</li>
          </ol>
        </Notice>
      );
    case "unsupported":
      return <Notice {...UNSUPPORTED} />;
    case "checking-tilt":
    case "connecting":
      return <Waiting title="つないでいます" />;
    case "waiting":
      return (
        <WaitingForSeat
          reason={state.reason}
          phase={state.phase}
          onHeckle={onHeckle}
          onThrow={onThrow}
          onSpectate={onSpectate}
          onCancel={onCancelWait}
        />
      );
    case "spectating":
      return (
        <Spectating
          joiningQueue={state.joiningQueue}
          phase={state.phase}
          onHeckle={onHeckle}
          onThrow={onThrow}
          onJoinQueue={onJoinQueue}
          onCancel={onCancelWait}
        />
      );
    case "ended":
      return (
        <>
          {state.joint && <JointBand joint={state.joint} />}
          {state.reason === "left" ? (
            <Notice
              figure="wave"
              title="遊んでくれてありがとう"
              next="また遊ぶときは、スクリーンのQRを読み取ろう"
            />
          ) : (
            <Notice
              figure="wave"
              title="このルームは終了しました"
              reason="遊んでくれてありがとう！"
              next="また遊ぶときは、スクリーンのQRを読み取ってください。"
            />
          )}
        </>
      );
    case "closed":
      return <Notice {...CLOSED[state.replaced ? "replaced" : "lost"]} />;
    case "joined":
      return (
        <>
          <div className="joined" inert={state.reconnectingSince !== undefined}>
            {state.phase.kind === "lobby" ? (
              state.phase.howto === undefined ? (
                <Lobby
                  room={room}
                  joint={state.joint}
                  count={state.count}
                  input={state.input}
                  teamName={state.teamName}
                  leaving={state.leaving}
                  onLeave={onLeave}
                  onStart={onStart}
                  onSetTeamName={onSetTeamName}
                />
              ) : (
                <HowTo
                  room={room}
                  joint={state.joint}
                  ready={isHowtoReady(state)}
                  input={state.input}
                  onReady={onReady}
                />
              )
            ) : state.phase.kind === "playing" ? (
              state.phase.countdown === undefined ? (
                <Playing joint={state.joint} active={state.active} input={state.input} />
              ) : (
                <Countdown
                  key={state.phase.countdown.endsAt}
                  countdown={state.phase.countdown}
                  joint={state.joint}
                >
                  <Playing joint={state.joint} active={state.active} input={state.input} />
                </Countdown>
              )
            ) : (
              <Result
                joint={state.joint}
                result={state.phase.result}
                count={state.count}
                leaving={state.leaving}
                onLeave={onLeave}
                onRetry={onRetry}
              />
            )}
          </div>
          {state.reconnectingSince !== undefined ? (
            // since が変わった直後に、古い残り秒数を出さないよう作り直す
            <Reconnecting
              key={state.reconnectingSince}
              joint={state.joint}
              since={state.reconnectingSince}
            />
          ) : null}
        </>
      );
  }
}
