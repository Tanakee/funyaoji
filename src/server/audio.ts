import { AUDIO_CONTENT_TYPE, type AudioMetadata } from "../shared/audio.ts";

/** 音のファイルは、キーの名前を変えずに差し替えない（docs/cloudflare.md の「音のファイル」）ので、1日はブラウザに持たせる */
const CACHE_CONTROL = "public, max-age=86400";

/**
 * Workers KV の音のファイルを返す。キーが無ければ undefined。
 * KV には ETag が無いので、上げるときにメタデータに入れた etag（scripts/upload-audio.ts）を使う。
 * If-Match で外れたら 412、If-None-Match に合えば 304 を返す。形の崩れた条件のヘッダーは無視する。
 * KV には更新した時刻が無いので、If-Modified-Since・If-Unmodified-Since は見ない
 */
export async function serveAudio(
  kv: KVNamespace,
  key: string,
  request: Request,
): Promise<Response | undefined> {
  const { value, metadata } = await kv.getWithMetadata<AudioMetadata>(key, "stream");
  if (!value) return undefined;
  const headers = new Headers({
    "Content-Type": AUDIO_CONTENT_TYPE,
    "Cache-Control": CACHE_CONTROL,
  });
  const etag = metadata?.etag;
  if (etag !== undefined) {
    headers.set("ETag", etag);
    const status = conditionalStatus(request.headers, etag);
    if (status !== undefined) {
      await value.cancel();
      return new Response(null, { status, headers });
    }
  }
  return new Response(value, { headers });
}

/** 条件のヘッダーと ETag から、本文を返さないときの状態コードを決める（RFC 9110 の 13.2.2 の順） */
function conditionalStatus(headers: Headers, etag: string): 304 | 412 | undefined {
  const ifMatch = parseEntityTags(headers.get("If-Match"));
  if (ifMatch !== undefined && ifMatch !== "*" && !ifMatch.some((tag) => tag === etag)) return 412;
  const ifNoneMatch = parseEntityTags(headers.get("If-None-Match"));
  if (ifNoneMatch === "*") return 304;
  // If-None-Match は弱い比較。W/ を外して比べる
  if (ifNoneMatch?.some((tag) => tag.replace(/^W\//, "") === etag)) return 304;
  return undefined;
}

const ENTITY_TAG = /^(W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/;

/** "*" か、ETag の並び。ヘッダーが無いか、形が崩れていれば undefined */
function parseEntityTags(value: string | null): "*" | string[] | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === "*") return "*";
  const tags = trimmed.split(",").map((tag) => tag.trim());
  return tags.every((tag) => ENTITY_TAG.test(tag)) ? tags : undefined;
}
