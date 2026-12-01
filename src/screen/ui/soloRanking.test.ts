import * as v from "valibot";
import { describe, expect, test } from "vite-plus/test";
import { TeamName } from "../../shared/api.ts";
import { soloNameMessage } from "./soloRanking.ts";

describe("soloNameMessage", () => {
  test.each([
    ["あ".repeat(11), "名前は10文字までです"],
    ["a\nb", "名前に改行や見えない文字は使えません"],
    ["​​", "名前に改行や見えない文字は使えません"],
    ["‍", "名前を入れてください"],
    ["\uD800", "名前に壊れた文字が含まれています"],
  ])("チーム名のエラーの「チーム名」を「名前」に言い換える（%j）", (input, expected) => {
    const result = v.safeParse(TeamName, input);
    expect(result.success).toBe(false);
    expect(soloNameMessage(result.issues![0].message)).toBe(expected);
  });

  test("「チーム名」を含まない文はそのまま", () => {
    expect(soloNameMessage("その名前は使えません")).toBe("その名前は使えません");
  });
});
