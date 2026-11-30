import { describe, expect, it } from "vite-plus/test";
import { parseSoloPad, showsKeyLetters } from "./soloPad.ts";

describe("parseSoloPad", () => {
  it("?pad= の b と c を読み、ほかは勧めの a にする", () => {
    expect(parseSoloPad("")).toBe("a");
    expect(parseSoloPad("?pad=a")).toBe("a");
    expect(parseSoloPad("?pad=b")).toBe("b");
    expect(parseSoloPad("?bgmotion=off&pad=c")).toBe("c");
    expect(parseSoloPad("?pad=x")).toBe("a");
  });
});

describe("showsKeyLetters", () => {
  it("指で触る端末では、キーの字の札（c）のときだけ字を出す", () => {
    expect(showsKeyLetters("a", true)).toBe(false);
    expect(showsKeyLetters("b", true)).toBe(false);
    expect(showsKeyLetters("c", true)).toBe(true);
  });

  it("指で触らない端末では、どの案でも字を出す（キーボードで遊べる）", () => {
    expect(showsKeyLetters("a", false)).toBe(true);
    expect(showsKeyLetters("b", false)).toBe(true);
    expect(showsKeyLetters("c", false)).toBe(true);
  });
});
