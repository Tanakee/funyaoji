import { describe, expect, test } from "vite-plus/test";
import { audioEtag, type AudioMetadata } from "../shared/audio.ts";
import { serveAudio } from "./audio.ts";

const BYTES = new Uint8Array([1, 2, 3, 4]);
const ETAG = await audioEtag(BYTES);

/** getWithMetadata の "stream" だけを持つ、KV の代わり */
function fakeKv(entries: Record<string, { bytes: Uint8Array; metadata?: AudioMetadata }>) {
  return {
    async getWithMetadata(key: string) {
      const entry = entries[key];
      if (!entry) return { value: null, metadata: null, cacheStatus: null };
      return {
        value: new Blob([new Uint8Array(entry.bytes)]).stream(),
        metadata: entry.metadata ?? null,
        cacheStatus: null,
      };
    },
  } as unknown as KVNamespace;
}

const kv = fakeKv({ "sfx/a.mp3": { bytes: BYTES, metadata: { etag: ETAG } } });

function get(headers: Record<string, string> = {}, store = kv, key = "sfx/a.mp3") {
  return serveAudio(store, key, new Request("http://localhost/audio/" + key, { headers }));
}

describe("audioEtag", () => {
  test("中身の SHA-256 を、引用符で囲んだ16進で返す", async () => {
    expect(await audioEtag(new Uint8Array())).toBe(
      '"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"',
    );
  });
});

describe("serveAudio", () => {
  test("中身と、Content-Type・ETag・Cache-Control を返す", async () => {
    const response = await get();
    expect(response?.status).toBe(200);
    expect(response?.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(response?.headers.get("ETag")).toBe(ETAG);
    expect(response?.headers.get("Cache-Control")).toBe("public, max-age=86400");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(BYTES);
  });

  test("キーが無ければ undefined を返す", async () => {
    expect(await get({}, kv, "sfx/missing.mp3")).toBeUndefined();
  });

  test.each([ETAG, `W/${ETAG}`, `"x", ${ETAG}`, "*"])(
    "If-None-Match が %s なら 304 を返す",
    async (ifNoneMatch) => {
      const response = await get({ "If-None-Match": ifNoneMatch });
      expect(response?.status).toBe(304);
      expect(response?.headers.get("ETag")).toBe(ETAG);
      expect(response?.headers.get("Cache-Control")).toBe("public, max-age=86400");
      expect(await response?.text()).toBe("");
    },
  );

  test.each(['"x"', `W/${ETAG}`])("If-Match が %s なら 412 を返す", async (ifMatch) => {
    const response = await get({ "If-Match": ifMatch });
    expect(response?.status).toBe(412);
    expect(response?.headers.get("ETag")).toBe(ETAG);
  });

  test.each([ETAG, "*"])("If-Match が %s なら中身を返す", async (ifMatch) => {
    expect((await get({ "If-Match": ifMatch }))?.status).toBe(200);
  });

  test("If-Match で外れたときは、If-None-Match に合っても 412 にする", async () => {
    const response = await get({ "If-Match": '"x"', "If-None-Match": ETAG });
    expect(response?.status).toBe(412);
  });

  test.each<Record<string, string>>([
    { "If-None-Match": ETAG.slice(1, -1) },
    { "If-Match": "x" },
    { "If-Modified-Since": "Sat, 01 Jan 2000 00:00:00 GMT" },
    { "If-Unmodified-Since": "Sat, 01 Jan 2000 00:00:00 GMT" },
  ])("形の崩れた条件と、日付の条件は無視する（%o）", async (headers) => {
    expect((await get(headers))?.status).toBe(200);
  });

  test("メタデータに etag が無ければ、ETag を付けず、条件を見ずに中身を返す", async () => {
    const store = fakeKv({ "sfx/a.mp3": { bytes: BYTES } });
    const response = await get({ "If-None-Match": "*" }, store);
    expect(response?.status).toBe(200);
    expect(response?.headers.has("ETag")).toBe(false);
  });
});
