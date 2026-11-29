import { describe, expect, it } from "vite-plus/test";
import { FPS, jointLevels, lowLevel, OpsLevel, OpsStats } from "./ops.ts";

describe("運営の表示の判定", () => {
  it.each([
    [149, 25, 499, 0, 0, OpsLevel.Normal],
    [150, 24, 500, 1, 1, OpsLevel.Warn],
    [299, 10, 1999, 29, 1, OpsLevel.Warn],
    [300, 9, 2000, 30, 0, OpsLevel.Bad],
  ])(
    "各指標をしきい値で判定する（中央値 %i ms）",
    (median, tiltsPerSecond, ageMs, recentGaps, missed, level) => {
      const stats = { ...new OpsStats().read("leftHip", 0), tiltsPerSecond, ageMs, recentGaps };
      expect(jointLevels("connected", { latest: 400, median, missed }, stats)).toEqual({
        phone: OpsLevel.Normal,
        latency: level,
        rate: level,
        age: level,
        gaps: level,
      });
    },
  );

  it("応答なしは遅延が取得できていなくても悪いと判定する", () => {
    const stats = new OpsStats().read("leftHip", 0);
    expect(jointLevels("connected", { latest: null, median: null, missed: 2 }, stats).latency).toBe(
      OpsLevel.Bad,
    );
  });

  it("スマホがつながっている間だけ計測値を判定する", () => {
    const stats = { ...new OpsStats().read("leftHip", 0), ageMs: 3_000, recentGaps: 40 };
    const latency = { latest: 400, median: 400, missed: 2 };
    const normal = {
      latency: OpsLevel.Normal,
      rate: OpsLevel.Normal,
      age: OpsLevel.Normal,
      gaps: OpsLevel.Normal,
    };
    expect(jointLevels("empty", latency, stats)).toEqual({ ...normal, phone: OpsLevel.Normal });
    expect(jointLevels("waiting", latency, stats)).toEqual({ ...normal, phone: OpsLevel.Bad });
  });

  it("FPS は50未満で注意、30未満で悪いと判定する", () => {
    expect([50, 49, 30, 29].map((fps) => lowLevel(fps, FPS))).toEqual([
      OpsLevel.Normal,
      OpsLevel.Warn,
      OpsLevel.Warn,
      OpsLevel.Bad,
    ]);
  });
});

describe("関節の計測", () => {
  it("直近1秒の受信数と最後の受信からの経過時間を返す", () => {
    const stats = new OpsStats();
    expect(stats.read("leftHip", 0).ageMs).toBeUndefined();
    stats.recordTilt("leftHip", 900, 0);
    stats.recordTilt("leftHip", 901, 999);
    expect(stats.read("leftHip", 999)).toMatchObject({ tiltsPerSecond: 2, ageMs: 0 });
    expect(stats.read("leftHip", 1_000)).toMatchObject({ tiltsPerSecond: 1, ageMs: 1 });
    expect(stats.read("leftHip", 2_000)).toMatchObject({ tiltsPerSecond: 0, ageMs: 1_001 });
  });

  it("直近10秒と累計の抜けを数え、関節のリセットで番号を数え直す", () => {
    const stats = new OpsStats();
    stats.recordTilt("leftHip", 900, 100);
    stats.recordTilt("leftHip", 903, 200);
    stats.recordTilt("leftHip", 905, 300);
    stats.recordTilt("rightHip", 10, 300);
    expect(stats.read("leftHip", 300)).toMatchObject({ totalGaps: 3, recentGaps: 3 });
    expect(stats.read("leftHip", 10_200)).toMatchObject({ totalGaps: 3, recentGaps: 1 });
    stats.reset("leftHip");
    expect(stats.read("leftHip", 10_200)).toMatchObject({
      totalGaps: 0,
      recentGaps: 0,
      ageMs: undefined,
    });
    stats.recordTilt("leftHip", 999, 10_300);
    expect(stats.read("leftHip", 10_300)).toMatchObject({ totalGaps: 0, tiltsPerSecond: 1 });
    expect(stats.read("rightHip", 10_300).ageMs).toBe(10_000);
    stats.reset();
    expect(stats.read("rightHip", 10_300).ageMs).toBeUndefined();
  });

  it("遅延は約1秒ごとに最大30点を残す", () => {
    const stats = new OpsStats();
    for (let i = 0; i <= 30; i++) {
      stats.recordLatency("leftHip", i, i * 1_000);
      stats.recordLatency("leftHip", 400, i * 1_000 + 100);
    }
    expect(stats.read("leftHip", 31_000).latencyHistory).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 1),
    );
    stats.reset("leftHip");
    expect(stats.read("leftHip", 31_000).latencyHistory).toEqual([]);
  });
});
