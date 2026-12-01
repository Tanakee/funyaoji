import { expect, it } from "vite-plus/test";
import { rankingRows, theoryTimeMs } from "./resultRows.ts";

const rankings = [1000, 2000, 3000, 4000, 5000, 6000].map((timeMs, index) => ({
  rank: index + 1,
  teamName: `チーム${index + 1}`,
  timeMs,
  createdAt: index + 1,
}));
const top = rankings.slice(0, 5).map(({ rank, teamName, timeMs }) => ({
  kind: "team",
  rank,
  teamName,
  timeMs,
  current: false,
}));

it("モードごとの理論記録を返す", () => {
  expect(theoryTimeMs("normal")).toBe(6804);
  expect(theoryTimeMs("hard")).toBe(7446);
  expect(theoryTimeMs("obstacle")).toBeUndefined();
});

it("AI が最速なら先頭に入れる", () => {
  expect(rankingRows({ rankings, aiTimeMs: 900 })).toEqual([{ kind: "ai", timeMs: 900 }, ...top]);
});

it("AI は同タイムのチームの後ろに入れる", () => {
  expect(rankingRows({ rankings, aiTimeMs: 2000 })).toEqual([
    ...top.slice(0, 2),
    { kind: "ai", timeMs: 2000 },
    ...top.slice(2),
  ]);
});

it("AI の記録がなければチームの行だけ返す", () => {
  expect(rankingRows({ rankings })).toEqual(top);
});

it("順位と記録日時が一致する上位のチームを今回の記録にする", () => {
  expect(rankingRows({ rankings, entry: { ...rankings[1] } })).toEqual([
    top[0],
    { ...top[1], current: true },
    ...top.slice(2),
  ]);
  const entry = { ...rankings[1], createdAt: 99 };
  expect(rankingRows({ rankings, entry })[1]).toEqual(top[1]);
});

it("12位の記録は省略行の後ろに出し、AI は12位の直前に入れる", () => {
  const entry = { rank: 12, teamName: "今回のチーム", timeMs: 12_000, createdAt: 12 };
  expect(rankingRows({ rankings, entry, aiTimeMs: 7000 })).toEqual([
    ...top,
    { kind: "gap" },
    { kind: "ai", timeMs: 7000 },
    { kind: "team", rank: 12, teamName: entry.teamName, timeMs: 12_000, current: true },
  ]);
});

it("チームがいなければ AI の行だけか空の配列を返す", () => {
  expect(rankingRows({ rankings: [], aiTimeMs: 6804 })).toEqual([{ kind: "ai", timeMs: 6804 }]);
  expect(rankingRows({ rankings: [] })).toEqual([]);
});

it.each([
  [57, 5, [1, 2, 3, 4, 5, "gap", 55, 56, 57, 58, 59]],
  [7, 3, [1, 2, 3, "gap", 5, 6, 7, 8, 9]],
  [6, 5, [1, 2, 3, 4, 5, 6, 7, 8]],
] as const)("%i位を前後2件と表示する（上位%i件）", (rank, aroundTop, expected) => {
  const around = Array.from({ length: 5 }, (_, index) => {
    const position = rank - 2 + index;
    return {
      rank: position,
      teamName: `チーム${position}`,
      timeMs: position * 1000,
      createdAt: position,
    };
  });
  const rows = rankingRows({ rankings, entry: around[2], around, limit: 5, aroundTop });
  expect(rows.map((row) => (row.kind === "team" ? row.rank : row.kind))).toEqual(expected);
  expect(rows.filter((row) => row.kind === "team" && row.current)).toMatchObject([{ rank }]);
  const withAI = rankingRows({
    rankings,
    entry: around[2],
    around,
    limit: 5,
    aroundTop,
    aiTimeMs: (rank - 1) * 1000,
  });
  const ai = withAI.findIndex((row) => row.kind === "ai");
  expect(withAI[ai + 1]).toMatchObject({ kind: "team", rank });
});

it("表示中の全記録が AI より速ければ、AI は末尾に置く", () => {
  const rows = rankingRows({ rankings, aiTimeMs: 10_000 });
  expect(rows.at(-1)).toEqual({ kind: "ai", timeMs: 10_000 });
});
