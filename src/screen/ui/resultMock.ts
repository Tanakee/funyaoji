import { RANKING_TOP_COUNT, type RankingEntry } from "../../shared/api.ts";
import * as v from "valibot";
import { JOINTS, Mode, type Joint, type PlayResult } from "../../shared/messages.ts";
import { SPEECH } from "../game/speech.ts";

export interface ResultMock {
  result: PlayResult;
  speech: string | undefined;
  mode: Mode;
  teamName: string;
  joints: readonly Joint[];
  ranking: { rankings: RankingEntry[]; entry?: RankingEntry };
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
    const entry = { rank, teamName, timeMs: GOAL_TIME_MS, createdAt: board.length + 1 };
    // 今回のタイムが、その順位に収まるように、ほかのチームのタイムを前後に並べ直す
    const others = board.map(({ teamName: name }, index) => {
      const timeMs =
        rank > RANKING_TOP_COUNT
          ? 9840 + index * 440
          : index < rank - 1
            ? GOAL_TIME_MS - (rank - 1 - index) * 420
            : GOAL_TIME_MS + (index - rank + 2) * 610;
      return { teamName: name, timeMs, createdAt: index + 1 };
    });
    const ranked = rank <= RANKING_TOP_COUNT ? [...others] : others;
    if (rank <= RANKING_TOP_COUNT) ranked.splice(rank - 1, 0, entry);
    return {
      result: { outcome, distanceM: 10, timeMs: GOAL_TIME_MS },
      speech: undefined,
      mode,
      teamName,
      joints: JOINTS,
      ranking: {
        rankings: ranked
          .slice(0, RANKING_TOP_COUNT)
          .map((row, index) => ({ ...row, rank: index + 1 })),
        entry,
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
    ranking: { rankings },
  };
}
