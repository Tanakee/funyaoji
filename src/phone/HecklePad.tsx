import { useEffect, useState } from "react";
import {
  HECKLE_INTERVAL_MS,
  HECKLE_LABELS,
  HECKLE_STAMPS,
  type HeckleStamp,
} from "../shared/heckle.ts";
import { canHeckle, type RoomPhase } from "./model.ts";

/**
 * 野次のスタンプのボタン。順番待ちと野次専門の画面に出す。
 * 押せるのはプレイ中（カウントダウンが終わってから）だけ。押したら HECKLE_INTERVAL_MS は押せない
 */
export function HecklePad({
  phase,
  onHeckle,
}: {
  phase: RoomPhase | undefined;
  onHeckle: (stamp: HeckleStamp) => boolean;
}) {
  const open = useHeckleOpen(phase);
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), HECKLE_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [cooling]);

  return (
    <section className="heckle-pad" aria-label="野次">
      <p className="heckle-hint">{open ? "野次をとばそう" : "プレイが始まったら野次れるよ"}</p>
      <div className="heckle-buttons">
        {HECKLE_STAMPS.map((stamp) => (
          <button
            key={stamp}
            type="button"
            className="phone-button heckle-button"
            disabled={!open || cooling}
            onClick={() => {
              if (onHeckle(stamp)) setCooling(true);
            }}
          >
            {HECKLE_LABELS[stamp]}
          </button>
        ))}
      </div>
    </section>
  );
}

/** プレイ中でカウントダウンが終わっているか。カウントダウンの終わる時刻に、表示を変える */
function useHeckleOpen(phase: RoomPhase | undefined): boolean {
  const [open, setOpen] = useState(() => canHeckle(phase, performance.now()));
  useEffect(() => {
    const now = performance.now();
    setOpen(canHeckle(phase, now));
    if (phase?.kind !== "playing" || phase.countdown === undefined) return;
    const wait = phase.countdown.endsAt - now;
    if (wait <= 0) return;
    const timer = setTimeout(() => setOpen(canHeckle(phase, performance.now())), wait);
    return () => clearTimeout(timer);
  }, [phase]);
  return open;
}
