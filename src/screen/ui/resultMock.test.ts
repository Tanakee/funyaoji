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
    boards: { all: { entry: { rank: 2, teamName: "ふにゃチーム", timeMs: 14_260 } } },
  });
  expect(mock.boards.all.rankings[1]).toEqual(mock.boards.all.entry);
  const times = mock.boards.all.rankings.map((entry) => entry.timeMs);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(mock.boards.all.rankings.map((entry) => entry.rank)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  ]);
});

it("上位10件の外のゴール結果は上位の一覧に入れない", () => {
  const mock = parseResultMock("?outcome=goal&rank=12&mode=obstacle&team=新チーム")!;
  expect(mock.mode).toBe("obstacle");
  expect(mock.boards.all.entry).toMatchObject({ rank: 12, teamName: "新チーム" });
  expect(mock.boards.all.rankings).toHaveLength(10);
  expect(mock.boards.all.rankings.every((entry) => entry.timeMs < 14_260)).toBe(true);
  expect(mock.boards.all.around?.map((entry) => entry.rank)).toEqual([10, 11, 12, 13, 14]);
  expect(mock.boards.all.around?.[0]).toEqual(mock.boards.all.rankings[9]);
  const times = mock.boards.all.around!.map((entry) => entry.timeMs);
  expect(times).toEqual(times.toSorted((a, b) => a - b));
  expect(mock.boards.week.entry?.rank).toBe(6);
  expect(mock.boards.day.rankings).toHaveLength(4);
  expect(mock.boards.day.entry?.rank).toBe(1);
});

it("切断のモックでは右ひざの接続を外す", () => {
  const mock = parseResultMock("?outcome=disconnected")!;
  expect(mock.result).toEqual({ outcome: "disconnected", distanceM: 1.72 });
  expect(mock.joints).toEqual(["rightHip", "leftHip", "leftKnee"]);
  expect(mock.speech).toBeUndefined();
  for (const board of Object.values(mock.boards)) expect(board.entry).toBeUndefined();
});
