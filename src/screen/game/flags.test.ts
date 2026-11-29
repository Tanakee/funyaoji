import { Graphics } from "pixi.js";
import { expect, test } from "vite-plus/test";
import { BACKDROP_COLORS } from "./backdrop.ts";
import { drawFlag, FLAG_PATTERNS, parseFlagStyle, type FlagStyle } from "./flags.ts";

test("?flags=b だけ三角旗にし、無いときとほかの値は国旗の形にする", () => {
  expect(parseFlagStyle("")).toBe("a");
  expect(parseFlagStyle("?flags=a")).toBe("a");
  expect(parseFlagStyle("?flags=b")).toBe("b");
  expect(parseFlagStyle("?debug&flags=x")).toBe("a");
});

test("どの案のどの柄も紅を使わない", () => {
  for (const style of ["a", "b"] as FlagStyle[]) {
    for (let pattern = 0; pattern < FLAG_PATTERNS; pattern++) {
      const g = new Graphics();
      // 網点の塗りは、描く所では色の値を見ないので、仮の値を渡す
      drawFlag(g, 15, 2, pattern, style, BACKDROP_COLORS, {} as never);
      const colors = g.context.instructions.flatMap((instruction) => {
        const data = instruction.data as { style?: { color?: number } };
        return data.style?.color === undefined ? [] : [data.style.color];
      });
      expect(colors.length).toBeGreaterThan(0);
      expect(colors).not.toContain(BACKDROP_COLORS.beni);
    }
  }
});
