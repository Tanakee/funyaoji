import { HECKLE_LABELS } from "../../shared/heckle.ts";
import type { ShownHeckle } from "./session.ts";

/**
 * 野次のスタンプ。順番待ちと野次専門のスマホから届いたものを、画面の中心のまわりに吹き出しで出す。
 * 遊んでいる4人の画面を見にくくするのが目的なので、ゲームの上に重ねる。誰が送ったかは出さない
 */
export function Heckles({ heckles }: { heckles: readonly ShownHeckle[] }) {
  if (heckles.length === 0) return null;
  return (
    <div className="heckles" aria-hidden="true">
      {heckles.map((heckle) => (
        <span
          key={heckle.id}
          className={`heckle heckle-${heckle.stamp}`}
          style={{
            left: `${heckle.x * 100}%`,
            top: `${heckle.y * 100}%`,
            rotate: `${heckle.tilt}deg`,
          }}
        >
          {HECKLE_LABELS[heckle.stamp]}
        </span>
      ))}
    </div>
  );
}
