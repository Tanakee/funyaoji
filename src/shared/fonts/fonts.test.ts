import { expect, it } from "vite-plus/test";
import { parseFontSet } from "./fonts.ts";

it("クエリで指定したフォントセットを選ぶ", () => {
  expect(parseFontSet("?font=a")).toBe("a");
  expect(parseFontSet("?font=b")).toBe("b");
  expect(parseFontSet("?room=1234&font=c")).toBe("c");
});

it("フォントセットが未指定か不明なら a を選ぶ", () => {
  expect(parseFontSet("")).toBe("a");
  expect(parseFontSet("?font=")).toBe("a");
  expect(parseFontSet("?font=unknown")).toBe("a");
});
