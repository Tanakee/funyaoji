import { expect, test } from "vite-plus/test";
import { STATION_NOTICE, stationMotion } from "./station-motion.ts";

test("ゴールでは150msから350msかけて戸を閉め、950msで放送を出す（FINISH が消えたあと）", () => {
  const at = (ms: number) => stationMotion("goal", ms);
  expect(at(150)).toMatchObject({ door: "open", close: 0, notice: undefined });
  expect(at(325)).toMatchObject({ door: "closing", close: 0.875 });
  expect(at(500)).toMatchObject({ door: "closed", close: 1, notice: undefined });
  expect(at(949).notice).toBeUndefined();
  expect(at(950)).toMatchObject({ notice: STATION_NOTICE.goal, noticeAgeMs: 0 });
  expect(at(5000)).toMatchObject({ door: "closed", trainX: 0, notice: STATION_NOTICE.goal });
});

test.each(["fell", "sat"] as const)(
  "%s ではすぐ放送を出し、閉扉後の800msから発車する",
  (outcome) => {
    const at = (ms: number) => stationMotion(outcome, ms);
    expect(at(0)).toMatchObject({ door: "open", notice: STATION_NOTICE.impact, noticeAgeMs: 0 });
    expect(at(100).door).toBe("open");
    expect(at(101).door).toBe("closing");
    expect(at(450).door).toBe("closed");
    expect(at(800).trainX).toBe(0);
    expect(at(1300).trainX).toBe(0.75);
    expect(at(1800).trainX).toBe(3);
  },
);

test("次の走りと練習では扉・電車・放送を元に戻す", () => {
  expect(stationMotion(undefined, 4000)).toMatchObject({
    door: "open",
    close: 0,
    trainX: 0,
    notice: undefined,
  });
});
