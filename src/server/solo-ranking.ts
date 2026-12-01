import { RANKING_MAX_TIME_MS, SOLO_INPUT_HZ, type SoloInputLog } from "../shared/api.ts";
import { MODES, type Mode } from "../shared/messages.ts";
import { theoryTimeMs } from "./room-ranking.ts";

export const SOLO_PLAY_TTL_MS = RANKING_MAX_TIME_MS + 60_000;
const SOLO_EARLY_TOLERANCE_MS = 2_000;
const SOLO_LATE_TOLERANCE_MS = 5_000;

/** AI の記録（理論値）の、この割合より速いタイムは、人の走りではないとして断る */
const SOLO_MIN_TIME_RATIO = 0.5;

/**
 * このモードで、載せるタイムの下限（ms）。AI の記録の半分。
 * 障害物競走と駆け込み乗車には AI の記録が無い。おじさんの体と物理、ゴールまでの 10m はノーマルと同じで、
 * 障害物は進みを遅らせるだけなので、ノーマルの AI の記録を使う
 */
export function soloMinTimeMs(mode: Mode): number {
  const aiTimeMs = theoryTimeMs(mode) ?? theoryTimeMs("normal");
  return aiTimeMs === undefined ? 0 : aiTimeMs * SOLO_MIN_TIME_RATIO;
}

export function judgeSoloTime({
  mode,
  startedAt,
  now,
  timeMs,
}: {
  mode: Mode;
  startedAt: number;
  now: number;
  timeMs: number;
}):
  | { ok: true; elapsedMs: number }
  | { ok: false; reason: "too-fast" | "time-mismatch"; elapsedMs: number } {
  const elapsedMs = now - startedAt;
  // ID を取ってすぐ小さなタイムを送る走りを、時間の辻褄より先に断る
  if (timeMs < soloMinTimeMs(mode)) return { ok: false, reason: "too-fast", elapsedMs };
  if (timeMs > elapsedMs + SOLO_EARLY_TOLERANCE_MS || elapsedMs > timeMs + SOLO_LATE_TOLERANCE_MS) {
    return { ok: false, reason: "time-mismatch", elapsedMs };
  }
  return { ok: true, elapsedMs };
}

export function validSoloInputs({ steps }: SoloInputLog, timeMs: number): boolean {
  if (steps[0]?.[0] !== 0) return false;
  const maxStep = Math.ceil(timeMs / 1000 / (1 / SOLO_INPUT_HZ));
  return steps.every(([step], i) => step <= maxStep && (i === 0 || step > steps[i - 1]![0]));
}

/** プレイの ID に入れる中身。startedAt は ID を出したときのサーバーの時計（ms） */
export type SoloPlay = { mode: Mode; startedAt: number; nonce: string };

const PLAY_ID_PATTERN = new RegExp(
  `^(${MODES.join("|")})\\.(\\d{1,15})\\.([0-9a-f]{32})\\.([0-9a-f]{64})$`,
);
const encoder = new TextEncoder();
const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** ランキングの Durable Object が持つ鍵（32バイト）から、署名の鍵を作る */
export function importSoloPlayKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new Uint8Array(raw),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * プレイの ID を出す。モード・時刻・乱数を、ランキングの Durable Object の鍵で署名して並べる。
 * サーバーに状態を持たないので、開始では Durable Object も SQLite も使わない
 */
export async function signSoloPlay(key: CryptoKey, mode: Mode, startedAt: number): Promise<string> {
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const payload = `${mode}.${startedAt}.${nonce}`;
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${toHex(new Uint8Array(signature))}`;
}

/** 署名が合えば ID の中身を返す。形か署名が合わなければ undefined */
export async function verifySoloPlay(
  key: CryptoKey,
  playId: string,
): Promise<SoloPlay | undefined> {
  const match = PLAY_ID_PATTERN.exec(playId);
  if (!match) return undefined;
  const [, mode, startedAt, nonce, signature] = match;
  const bytes = Uint8Array.from(signature!.match(/../g)!, (hex) => parseInt(hex, 16));
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    bytes,
    encoder.encode(`${mode}.${startedAt}.${nonce}`),
  );
  return ok ? { mode: mode as Mode, startedAt: Number(startedAt), nonce: nonce! } : undefined;
}
