import { RANKING_PERIOD_LABELS, RANKING_PERIODS, type RankingPeriod } from "../../shared/api.ts";
import type { ScreenSession } from "./session.ts";

export function RankingPeriodTabs({
  session,
  period,
  showKeys = false,
}: {
  session: ScreenSession;
  period: RankingPeriod;
  showKeys?: boolean;
}) {
  return (
    <div className="ranking-period-tabs" role="group" aria-label="ランキングの期間">
      {RANKING_PERIODS.map((value, index) => (
        <button
          key={value}
          type="button"
          aria-pressed={period === value}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => session.setRankingPeriod(value)}
        >
          {RANKING_PERIOD_LABELS[value]}
          {showKeys && <kbd>{index + 1}</kbd>}
        </button>
      ))}
    </div>
  );
}
