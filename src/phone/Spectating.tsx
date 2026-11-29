import type { HeckleStamp } from "../shared/heckle.ts";
import { HecklePad } from "./HecklePad.tsx";
import type { RoomPhase } from "./model.ts";
import { Waiting } from "./templates.tsx";

/** P2b 野次専門。席が空いても入らない。「参加列に入る」で参加列の後ろにつく */
export function Spectating({
  joiningQueue,
  phase,
  onHeckle,
  onThrow,
  onJoinQueue,
  onCancel,
}: {
  phase: RoomPhase | undefined;
  onHeckle: (stamp: HeckleStamp) => boolean;
  onThrow: () => boolean;
  /** 「参加列に入る」を押して、傾きの許可やサーバーの返事を待っている */
  joiningQueue: boolean;
  onJoinQueue: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="phone-content seat-waiting">
      <Waiting title="野次で見ています">
        <p className="seat-waiting-hint">席が空いても入りません</p>
      </Waiting>
      <HecklePad phase={phase} onHeckle={onHeckle} onThrow={onThrow} />
      <button type="button" className="big-button" onClick={onJoinQueue} disabled={joiningQueue}>
        参加列に入る
      </button>
      <button type="button" className="phone-button leave-button" onClick={onCancel}>
        やめる
      </button>
    </div>
  );
}
