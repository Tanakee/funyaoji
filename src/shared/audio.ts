const AUDIO_PREFIX = "/audio/";
const AUDIO_KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.mp3$/;

/** 音のファイルの Content-Type。キーは .mp3 だけを受け付ける（AUDIO_KEY_PATTERN） */
export const AUDIO_CONTENT_TYPE = "audio/mpeg";

/** Workers KV の音のファイルに付けるメタデータ。scripts/upload-audio.ts が書き、Worker が読む */
export interface AudioMetadata {
  /** 引用符を含めた ETag。中身の SHA-256（audioEtag） */
  etag?: string;
}

/** /audio/ の下の URL のパスから KV のキーを取り出す。決まった形でなければ undefined。Worker と開発サーバーで同じキーだけを受け付けるため */
export function audioKey(path: string): string | undefined {
  if (!path.startsWith(AUDIO_PREFIX)) return undefined;
  const key = path.slice(AUDIO_PREFIX.length);
  return AUDIO_KEY_PATTERN.test(key) ? key : undefined;
}

/** 音のファイルの ETag。中身の SHA-256 を16進で書き、引用符で囲む */
export async function audioEtag(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `"${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
}
