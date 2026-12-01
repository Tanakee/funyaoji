import * as v from "valibot";
import {
  CreateRoomRejected,
  CreateRoomResponse,
  RankingsResponse,
  SoloRankingsResponse,
  SoloRejectedResponse,
  SoloSavedResponse,
  StartSoloPlayResponse,
  type FinishSoloPlayRequest,
  type RankingEntry,
  type RankingPeriod,
} from "../shared/api.ts";
import type { InputMethod, Mode } from "../shared/messages.ts";

/** POST /api/rooms が断った理由ごとに、スクリーンに出す文 */
const REJECTED_MESSAGES: Record<CreateRoomRejected["reason"], string> = {
  "too-many-requests": "作る回数が多すぎます。1分ほど待ってから、開き直してください",
  "daily-limit": "今日はもう作れません。日本時間の朝9時に戻ります",
};

/** ルームの作成を、理由を付けて断られた（429） */
export class CreateRoomError extends Error {
  readonly reason: CreateRoomRejected["reason"];
  constructor(reason: CreateRoomRejected["reason"]) {
    super(REJECTED_MESSAGES[reason]);
    this.reason = reason;
  }
}

/** ルームを作り、ルームコードとスクリーンのトークンを返す（POST /api/rooms） */
export async function createRoom(signal?: AbortSignal): Promise<CreateRoomResponse> {
  const response = await fetch("/api/rooms", { method: "POST", signal });
  if (response.status === 429) {
    const rejected = v.safeParse(CreateRoomRejected, await response.json().catch(() => null));
    if (rejected.success) throw new CreateRoomError(rejected.output.reason);
  }
  if (!response.ok) {
    throw new Error(`/api/rooms が ${response.status} を返しました`);
  }
  const result = v.safeParse(CreateRoomResponse, await response.json());
  if (!result.success) {
    throw new Error("/api/rooms のレスポンスの形が違います");
  }
  return result.output;
}

/** ランキングの上位を、速い順に返す（GET /api/rankings）。モードと操作方法の組ごとに分かれる */
export async function fetchRankings(
  mode: Mode,
  input: InputMethod,
  period: RankingPeriod,
  signal?: AbortSignal,
): Promise<RankingEntry[]> {
  const query = new URLSearchParams({ mode, input, period });
  const response = await fetch(`/api/rankings?${query}`, { signal });
  if (!response.ok) {
    throw new Error(`/api/rankings が ${response.status} を返しました`);
  }
  const result = v.safeParse(RankingsResponse, await response.json());
  if (!result.success) {
    throw new Error("/api/rankings のレスポンスの形が違います");
  }
  return result.output.rankings;
}

export async function startSoloPlay(mode: Mode, signal: AbortSignal): Promise<string | undefined> {
  try {
    const response = await fetch("/api/solo/plays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
      signal,
    });
    if (!response.ok) return undefined;
    const result = v.safeParse(StartSoloPlayResponse, await response.json());
    return result.success ? result.output.playId : undefined;
  } catch {
    return undefined;
  }
}

type FinishSoloPlayResult =
  | ({ status: "saved" } & SoloSavedResponse)
  | ({ status: "rejected" } & SoloRejectedResponse)
  | { status: "error" };

export async function finishSoloPlay(
  playId: string,
  body: FinishSoloPlayRequest,
  signal?: AbortSignal,
): Promise<FinishSoloPlayResult> {
  try {
    const response = await fetch(`/api/solo/plays/${encodeURIComponent(playId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) {
      const saved = v.safeParse(SoloSavedResponse, await response.json());
      if (saved.success) return { status: "saved", ...saved.output };
    } else if (response.status === 409) {
      const rejected = v.safeParse(SoloRejectedResponse, await response.json());
      if (rejected.success) return { status: "rejected", ...rejected.output };
    }
  } catch {
    return { status: "error" };
  }
  return { status: "error" };
}

export async function fetchSoloRankings(
  mode: Mode,
  period: RankingPeriod,
  entryId?: number,
  signal?: AbortSignal,
): Promise<SoloRankingsResponse> {
  const query = new URLSearchParams({ mode, period });
  if (entryId !== undefined) query.set("entry", String(entryId));
  const response = await fetch(`/api/solo/rankings?${query}`, { signal });
  if (!response.ok) throw new Error(`/api/solo/rankings が ${response.status} を返しました`);
  return v.parse(SoloRankingsResponse, await response.json());
}
