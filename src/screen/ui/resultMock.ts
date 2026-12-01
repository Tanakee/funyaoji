import { RANKING_TOP_COUNT, type RankingBoard, type RankingBoards } from "../../shared/api.ts";
import * as v from "valibot";
import { JOINTS, Mode, type Joint, type PlayResult } from "../../shared/messages.ts";
import { SPEECH } from "../game/speech.ts";

export interface ResultMock {
  result: PlayResult;
  speech: string | undefined;
  mode: Mode;
  teamName: string;
  joints: readonly Joint[];
  boards: RankingBoards;
}

const GOAL_TIME_MS = 14_260;
const board = [
  { teamName: "鴨川ランナーズ", timeMs: 9840 },
  { teamName: "ひざ小僧", timeMs: 11200 },
  { teamName: "西陣スプリント", timeMs: 12050 },
  { teamName: "まっすぐ走る会", timeMs: 13310 },
  { teamName: "たけのこ組", timeMs: 14900 },
  { teamName: "放課後クラブ", timeMs: 15420 },
  { teamName: "お茶の時間", timeMs: 17080 },
  { teamName: "もちもち団", timeMs: 18800 },
  { teamName: "四人五脚", timeMs: 21360 },
  { teamName: "のんびり隊", timeMs: 24010 },
];

function mockBoard(teamName: string, rank: number, topCount: number): RankingBoard {
  const entry = { rank, teamName, timeMs: GOAL_TIME_MS, createdAt: 0 };
  // 順位が大きくても、上位と前後のタイムが昇順になるようにする
  const step = Math.min(420, Math.floor((GOAL_TIME_MS - 9000) / rank));
  const row = (position: number) =>
    position === rank
      ? entry
      : {
          rank: position,
          teamName: board[position - 1]?.teamName ?? `チーム${position}`,
          timeMs: GOAL_TIME_MS + (position - rank) * step,
          createdAt: position,
        };
  const firstNeighbor = Math.max(1, rank - 2);
  return {
    rankings: Array.from({ length: topCount }, (_, index) => row(index + 1)),
    entry,
    around: Array.from({ length: rank + 3 - firstNeighbor }, (_, index) =>
      row(firstNeighbor + index),
    ),
  };
}

export function parseResultMock(search: string): ResultMock | undefined {
  const query = new URLSearchParams(search);
  const outcome = query.get("outcome");
  if (outcome !== "goal" && outcome !== "fell" && outcome !== "sat" && outcome !== "disconnected")
    return undefined;

  const value = query.get("mode");
  const mode = v.is(Mode, value) ? value : "normal";
  const teamName = query.get("team") || "ふにゃチーム";
  const rankings = board.map((row, index) => ({ ...row, rank: index + 1, createdAt: index + 1 }));

  if (outcome === "goal") {
    const rankParam = query.get("rank") ?? "";
    const requestedRank = Number(rankParam);
    const rank =
      /^\d+$/.test(rankParam) && requestedRank >= 1 && requestedRank <= 999 ? requestedRank : 2;
    return {
      result: { outcome, distanceM: 10, timeMs: GOAL_TIME_MS },
      speech: undefined,
      mode,
      teamName,
      joints: JOINTS,
      boards: {
        day: mockBoard(teamName, 1, 4),
        week: mockBoard(teamName, Math.min(rank, 6), RANKING_TOP_COUNT),
        all: mockBoard(teamName, rank, RANKING_TOP_COUNT),
      },
    };
  }

  const distanceM = { fell: 1.34, sat: 2.71, disconnected: 1.72 }[outcome];
  const speech = { fell: SPEECH.lines.fell[0], sat: SPEECH.lines.sat[7], disconnected: undefined }[
    outcome
  ];
  return {
    result: { outcome, distanceM },
    speech,
    mode,
    teamName,
    joints: outcome === "disconnected" ? JOINTS.filter((joint) => joint !== "rightKnee") : JOINTS,
    boards: { day: { rankings: rankings.slice(0, 4) }, week: { rankings }, all: { rankings } },
  };
}
