import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  canShareNatively,
  parseShareVariant,
  shareText,
  shareUrl,
  xIntentUrl,
  type ShareInput,
  type ShareVariant,
} from "./share.ts";

const base: ShareInput = { variant: "a", place: "screen", mode: "normal", timeMs: 11_550, rank: 3 };

it("?share= で案を選び、無効な値は a にする", () => {
  expect(parseShareVariant("")).toBe("a");
  expect(parseShareVariant("?share=b")).toBe("b");
  expect(parseShareVariant("?share=c")).toBe("c");
  expect(parseShareVariant("?share=z")).toBe("a");
});

it("案 a は、モード・タイム・順位と誘いを書く", () => {
  expect(shareText(base)).toBe(
    "4人でおじさんを操って「10m走・ノーマル」を11.55秒で走りぬきました！（ランキング3位）\nあなたは何秒で走らせられる？ #ふにゃおじ",
  );
  expect(shareText({ ...base, place: "solo", rank: undefined })).toBe(
    "ひとりでおじさんを操って「10m走・ノーマル」を11.55秒で走りぬきました！\nあなたは何秒で走らせられる？ #ふにゃおじ",
  );
});

it("案 b は、AI の記録と比べる。AI の記録が無い種目は案 a と同じ", () => {
  expect(shareText({ ...base, variant: "b" })).toContain("AI まであと4.75秒。");
  expect(shareText({ ...base, variant: "b", timeMs: 6000 })).toContain("AI に勝ちました！");
  expect(shareText({ ...base, variant: "b", mode: "obstacle" })).toBe(
    shareText({ ...base, mode: "obstacle" }),
  );
});

it("案 c は、糸を引いたのが誰かを書く", () => {
  expect(shareText({ ...base, variant: "c" })).toContain("糸を引いたのは4人のスマホ。");
  expect(shareText({ ...base, variant: "c", place: "solo" })).toContain(
    "糸を引いたのはひとりの指。",
  );
});

it("どの案も、全角を2字、URL を23字と数えても X の上限（280）に収まる", () => {
  for (const variant of ["a", "b", "c"] as ShareVariant[]) {
    for (const mode of ["normal", "hard", "obstacle", "station"] as const) {
      const text = shareText({ ...base, variant, mode, rank: 999 });
      expect(text.length * 2 + 1 + 23).toBeLessThanOrEqual(280);
    }
  }
});

it("画面ごとに、遊ぶ URL を変える", () => {
  expect(shareUrl("screen")).toBe("https://funyaoji.team-sweater.workers.dev/");
  expect(shareUrl("solo")).toBe("https://funyaoji.team-sweater.workers.dev/solo");
});

it("X の投稿の画面のリンクに、文と URL を入れる", () => {
  const link = new URL(xIntentUrl({ ...base, place: "solo" }));
  expect(link.origin + link.pathname).toBe("https://x.com/intent/post");
  expect(link.searchParams.get("text")).toBe(shareText({ ...base, place: "solo" }));
  expect(link.searchParams.get("url")).toBe("https://funyaoji.team-sweater.workers.dev/solo");
});

describe("canShareNatively", () => {
  afterEach(() => vi.unstubAllGlobals());
  const data = { text: "文", url: "https://example.com/" };

  it("指で触る端末で、共有の画面が使えるときだけ使う", () => {
    vi.stubGlobal("navigator", { share: () => Promise.resolve() });
    expect(canShareNatively(true, data)).toBe(true);
    expect(canShareNatively(false, data)).toBe(false);
  });

  it("共有の画面が無い、または渡せない内容なら使わない", () => {
    vi.stubGlobal("navigator", {});
    expect(canShareNatively(true, data)).toBe(false);
    vi.stubGlobal("navigator", { share: () => Promise.resolve(), canShare: () => false });
    expect(canShareNatively(true, data)).toBe(false);
  });
});
