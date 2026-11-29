import { UncleFigure } from "../shared/uncle-figure/UncleFigure.tsx";
import { needsTiltPermission } from "./tilt.ts";

export function Entry({
  askingPermission,
  onJoin,
  onWatch,
}: {
  askingPermission: boolean;
  onJoin: () => void;
  /** 「野次で見る」。傾きの許可は求めない */
  onWatch: () => void;
}) {
  return (
    <section className="entry phone-content" aria-label="参加前">
      <div className="entry-figure">
        <UncleFigure pose="hanging" rig="tied" />
      </div>
      <p className="entry-description">
        4人でスマホを傾けて、
        <br />
        おじさんを歩かせよう
      </p>
      <div className="entry-actions">
        {needsTiltPermission() ? (
          <p className="entry-permission">次に出る確認で「許可」を押して</p>
        ) : null}
        <button className="big-button" type="button" onClick={onJoin} disabled={askingPermission}>
          参加する
        </button>
        <button
          className="phone-button leave-button"
          type="button"
          onClick={onWatch}
          disabled={askingPermission}
        >
          野次で見る
        </button>
      </div>
    </section>
  );
}
