import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { canShareNatively, shareText, shareUrl, xIntentUrl, type ShareInput } from "./share.ts";

const base: ShareInput = { place: "screen", mode: "normal", timeMs: 11_550, rank: 3 };

it("モード・タイム・順位と誘いを書く", () => {
  expect(shareText(base)).toBe(
    "4人でおじさんを操って「10m走・ノーマル」を11.55秒で走りぬきました！（ランキング3位）\nあなたは何秒で走らせられる？ #ふにゃおじ",
  );
  expect(shareText({ ...base, place: "solo", rank: undefined })).toBe(
    "ひとりでおじさんを操って「10m走・ノーマル」を11.55秒で走りぬきました！\nあなたは何秒で走らせられる？ #ふにゃおじ",
  );
});

it.each([
  ["day", "（今日のランキング3位）"],
  ["week", "（今週のランキング3位）"],
  ["all", "（ランキング3位）"],
] as const)("%s の順位を投稿に入れる", (period, note) => {
  expect(shareText({ ...base, period })).toContain(note);
});

it("全角を2字、URL を23字と数えても X の上限（280）に収まる", () => {
  for (const mode of ["normal", "hard", "obstacle", "station"] as const) {
    const text = shareText({ ...base, mode, rank: 1001, period: "week" });
    expect(text.length * 2 + 1 + 23).toBeLessThanOrEqual(280);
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
