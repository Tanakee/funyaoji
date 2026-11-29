import type { HeckleStamp } from "../shared/heckle.ts";
import { HecklePad } from "./HecklePad.tsx";
import type { RoomPhase } from "./model.ts";
import { Waiting } from "./templates.tsx";

/** 断られた理由ごとの見出し。プレイ中は、4人そろわずに始めたときもあるので人数を言わない */
const TITLES = {
  full: "いま4人が遊んでいます",
  playing: "いまプレイ中です",
} as const;

/** P2a 順番待ち。満員かプレイ中に来たとき。席が空けば、来た順に自動で入る。「参加列を抜ける」で野次専門になる */
export function WaitingForSeat({
  reason,
  phase,
  onHeckle,
  onThrow,
  onSpectate,
  onCancel,
}: {
  reason: keyof typeof TITLES;
  phase: RoomPhase | undefined;
  onHeckle: (stamp: HeckleStamp) => boolean;
  onThrow: () => boolean;
  /** 「参加列を抜ける」。野次専門になる */
  onSpectate: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="phone-content seat-waiting">
      <Waiting title={TITLES[reason]}>
        <p className="seat-waiting-hint">席が空くまで待とう</p>
      </Waiting>
      <HecklePad phase={phase} onHeckle={onHeckle} onThrow={onThrow} />
      <button type="button" className="phone-button leave-button" onClick={onSpectate}>
        参加列を抜ける
      </button>
      <button type="button" className="big-button" onClick={onCancel}>
        やめる
      </button>
    </div>
  );
}
