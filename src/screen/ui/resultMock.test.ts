import { expect, it } from "vite-plus/test";
import { JOINTS } from "../../shared/messages.ts";
import { parseResultMock } from "./resultMock.ts";

it("outcome が無効ならモックを作らない", () => {
  expect(parseResultMock("")).toBeUndefined();
  expect(parseResultMock("?outcome=unknown")).toBeUndefined();
});

it.each(["", "&rank=0", "&rank=2.5", "&rank=1000"])("既定のゴール結果は2位になる (%s)", (rank) => {
  const mock = parseResultMock(`?outcome=goal${rank}`)!;
  expect(mock).toMatchObject({
    result: { outcome: "goal", distanceM: 10, timeMs: 14_260 },
    speech: undefined,
    mode: "normal",
    teamName: "ふにゃチーム",
    joints: JOINTS,
    ranking: { entry: { rank: 2, teamName: "ふにゃチーム", timeMs: 14_260 } },
  });
  expect(mock.ranking.rankings[1]).toEqual(mock.ranking.entry);
  const times = mock.ranking.rankings.map((entry) => entry.timeMs);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(mock.ranking.rankings.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

it("上位10件の外のゴール結果は上位の一覧に入れない", () => {
  const mock = parseResultMock("?outcome=goal&rank=12&mode=obstacle&team=新チーム")!;
  expect(mock.mode).toBe("obstacle");
  expect(mock.ranking.entry).toMatchObject({ rank: 12, teamName: "新チーム" });
  expect(mock.ranking.rankings).toHaveLength(10);
  expect(mock.ranking.rankings.every((entry) => entry.timeMs < 14_260)).toBe(true);
});

it("切断のモックでは右ひざの接続を外す", () => {
  const mock = parseResultMock("?outcome=disconnected")!;
  expect(mock.result).toEqual({ outcome: "disconnected", distanceM: 1.72 });
  expect(mock.joints).toEqual(["rightHip", "leftHip", "leftKnee"]);
  expect(mock.speech).toBeUndefined();
  expect(mock.ranking.entry).toBeUndefined();
});
