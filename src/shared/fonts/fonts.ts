import type { TextStyleFontWeight } from "pixi.js";

export type FontSetId = "a" | "b" | "c";

// 選んだ組のフォントだけを読むため、CSS を動的に import する
const loadFontSet = {
  a: () => import("./set-a.css"),
  b: () => import("./set-b.css"),
  c: () => import("./set-c.css"),
};

let ready: Promise<void> | undefined;

export function parseFontSet(search: string): FontSetId {
  const font = new URLSearchParams(search).get("font");
  return font === "b" || font === "c" ? font : "a";
}

export function applyFontSet(): Promise<void> {
  if (ready) return ready;
  const font = parseFontSet(location.search);
  document.documentElement.dataset.font = font;
  ready = loadFontSet[font]().then(
    () => undefined,
    () => undefined,
  );
  return ready;
}

export function fontsReady(): Promise<void> {
  return applyFontSet();
}

export function canvasFonts() {
  const style = getComputedStyle(document.documentElement);
  const value = (name: string) => style.getPropertyValue(name).trim();
  return {
    display: {
      family: value("--font-display"),
      weight: value("--font-display-weight") as TextStyleFontWeight,
    },
    body: {
      family: value("--font-body"),
      weight: value("--font-body-weight") as TextStyleFontWeight,
      strongWeight: value("--font-body-strong-weight") as TextStyleFontWeight,
    },
  };
}
