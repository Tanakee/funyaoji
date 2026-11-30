import * as v from "valibot";
import {
  CreateRoomRejected,
  CreateRoomResponse,
  RankingsResponse,
  type RankingEntry,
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

/** ルームを作り、ルームコードを返す（POST /api/rooms） */
export async function createRoom(signal?: AbortSignal): Promise<string> {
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
  return result.output.roomCode;
}

/** ランキングの上位を、速い順に返す（GET /api/rankings）。モードと操作方法の組ごとに分かれる */
export async function fetchRankings(mode: Mode, input: InputMethod): Promise<RankingEntry[]> {
  const query = new URLSearchParams({ mode, input });
  const response = await fetch(`/api/rankings?${query}`);
  if (!response.ok) {
    throw new Error(`/api/rankings が ${response.status} を返しました`);
  }
  const result = v.safeParse(RankingsResponse, await response.json());
  if (!result.success) {
    throw new Error("/api/rankings のレスポンスの形が違います");
  }
  return result.output.rankings;
}
