import { describe, expect, test } from "vite-plus/test";
import { RANKING_MAX_TIME_MS } from "../shared/api.ts";
import { judgeRanking, type Play } from "./room-ranking.ts";

const play: Play = { goAt: 10_000, mode: "hard", input: "camera", fullAtStart: true };

function judge(overrides: Partial<Parameters<typeof judgeRanking>[0]> = {}) {
  return judgeRanking({
    play,
    result: { outcome: "goal", distanceM: 10, timeMs: 3999.6 },
    teamName: "ふにゃ組",
    // GO! から6秒。タイムの4秒と、FINISH の2秒
    now: 16_000,
    screenConnectedAt: 0,
    ...overrides,
  });
}

function goal(timeMs: number) {
  return { outcome: "goal", distanceM: 10, timeMs } as const;
}

describe("judgeRanking", () => {
  test("開始時のモード・操作方法と保持したチーム名を使い、タイムを整数に丸める", () => {
    expect(judge()).toEqual({
      ok: true,
      request: { mode: "hard", input: "camera", teamName: "ふにゃ組", timeMs: 4000 },
      elapsedMs: 6000,
    });
  });

  test("開始・重複・関節・チーム名・タイムの順に調べる", () => {
    const invalid = { teamName: undefined, result: goal(0) };
    expect(judge({ ...invalid, play: undefined })).toEqual({ ok: false, reason: "not-playing" });
    expect(judge({ ...invalid, play: { ...play, ended: true, fullAtStart: false } })).toEqual({
      ok: false,
      reason: "duplicate",
    });
    expect(judge({ ...invalid, play: { ...play, fullAtStart: false } })).toEqual({
      ok: false,
      reason: "phones-missing",
    });
    expect(judge(invalid)).toEqual({ ok: false, reason: "no-team-name" });
    expect(judge({ result: invalid.result })).toEqual({ ok: false, reason: "invalid-time" });
  });

  test.each([0.4, -1, Infinity, NaN, RANKING_MAX_TIME_MS + 1])(
    "範囲外のタイム %s を断る",
    (time) => {
      expect(judge({ result: goal(time) })).toEqual({ ok: false, reason: "invalid-time" });
    },
  );

  test.each([1, RANKING_MAX_TIME_MS])("有効なタイムの境界 %sms を受け付ける", (time) => {
    expect(judge({ result: goal(time), now: play.goAt + time + 2000 }).ok).toBe(true);
  });

  test("タイムと FINISH の2秒を足した時間より、1秒を超えて早く届いた記録を断る", () => {
    expect(judge({ result: goal(5000) }).ok).toBe(true);
    expect(judge({ result: goal(5001) })).toEqual({
      ok: false,
      reason: "time-mismatch",
      elapsedMs: 6000,
    });
    // 待たずに送った短いタイムも断る
    expect(judge({ result: goal(1), now: play.goAt })).toEqual({
      ok: false,
      reason: "time-mismatch",
      elapsedMs: 0,
    });
  });

  test("実際に経過した時間より7秒を超えて短いタイムを断る", () => {
    expect(judge({ now: 21_000 }).ok).toBe(true);
    expect(judge({ now: 21_001, screenConnectedAt: play.goAt })).toEqual({
      ok: false,
      reason: "time-mismatch",
      elapsedMs: 11_001,
    });
  });

  test("GO! のあとにつなぎ直したときは遅れて届いた記録を許す", () => {
    expect(judge({ now: 60_000, screenConnectedAt: play.goAt + 1 }).ok).toBe(true);
    expect(judge({ result: goal(5001), screenConnectedAt: play.goAt + 1 })).toEqual({
      ok: false,
      reason: "time-mismatch",
      elapsedMs: 6000,
    });
  });
});
