import * as v from "valibot";
import { RANKING_MAX_TIME_MS, TeamName } from "../../shared/api.ts";
import type { Mode } from "../../shared/messages.ts";

const NAME_KEY = "funyaoji:solo-name";
const entryKey = (mode: Mode) => `funyaoji:solo-entry:${mode}`;

const StoredEntry = v.object({
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  timeMs: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(RANKING_MAX_TIME_MS)),
});
type StoredEntry = v.InferOutput<typeof StoredEntry>;

/**
 * 名前の欄に出すエラーの文。`TeamName` の文言の「チーム名」を「名前」に言い換える。
 * ひとりで遊ぶページに「チーム」は出ないため。`TeamName` の側は変えない（スクリーンとスマホの文言と、
 * 使えない言葉を足す変更とぶつけない）。「その名前は使えません」のように「チーム名」を含まない文はそのまま
 */
export function soloNameMessage(message: string): string {
  return message.replaceAll("チーム名", "名前");
}

export function readSoloName(getStorage: () => Storage): string | undefined {
  try {
    const result = v.safeParse(TeamName, getStorage().getItem(NAME_KEY));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
}

export function writeSoloName(getStorage: () => Storage, name: string | undefined): void {
  try {
    if (name === undefined) getStorage().removeItem(NAME_KEY);
    else getStorage().setItem(NAME_KEY, name);
  } catch {
    // 覚えられなくても、そのページを開いている間は使える
  }
}

export function readSoloEntry(getStorage: () => Storage, mode: Mode): StoredEntry | undefined {
  try {
    const value = getStorage().getItem(entryKey(mode));
    if (value === null) return undefined;
    const result = v.safeParse(StoredEntry, JSON.parse(value));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
}

export function writeSoloEntry(
  getStorage: () => Storage,
  mode: Mode,
  { id, timeMs }: StoredEntry,
): void {
  const previous = readSoloEntry(getStorage, mode);
  if (previous && previous.timeMs <= timeMs) return;
  try {
    getStorage().setItem(entryKey(mode), JSON.stringify({ id, timeMs }));
  } catch {
    // ブラウザに残せなくてもランキングには載る
  }
}

/** 覚えている記録が id のときだけ忘れる（読んでいるあいだに、新しい記録を覚え直していたら残す） */
export function forgetSoloEntry(getStorage: () => Storage, mode: Mode, id: number): void {
  if (readSoloEntry(getStorage, mode)?.id !== id) return;
  try {
    getStorage().removeItem(entryKey(mode));
  } catch {
    // 消せなくても、ロビーに自分の順位が出ないだけ
  }
}
