import type { UncleArt } from "../art.ts";
import { UNCLE_PLACEMENT } from "../uncle-art/placement.ts";

// AI の影の部位の絵（docs/screens.md の「AI の影」）。おじさんの部品の絵（uncle-art/）と同じ大きさと置き方で、
// 画像生成で作った。色を掛けないので、線の画像は無い
const { head, torso, thigh, shin } = UNCLE_PLACEMENT;

/** 影の絵の案。a: 藍の一色刷り、b: 影絵、c: 色の抜けた刷り */
export type GhostArtStyle = "a" | "b" | "c";

export function parseGhostArtStyle(search: string): GhostArtStyle {
  const value = new URLSearchParams(search).get("ghost");
  return value === "b" || value === "c" ? value : "a";
}

const art = (urls: Record<"head" | "torso" | "thigh" | "shin", string>): UncleArt => ({
  head: { normal: { ...head, src: urls.head } },
  torso: { ...torso, src: urls.torso },
  thigh: { ...thigh, src: urls.thigh },
  shin: { ...shin, src: urls.shin },
});

// 選んだ案の絵だけを読むように、URL は関数の中で作る
export function ghostArt(style: GhostArtStyle): UncleArt {
  switch (style) {
    case "b":
      return art({
        head: new URL("./b/head.png", import.meta.url).href,
        torso: new URL("./b/torso.png", import.meta.url).href,
        thigh: new URL("./b/thigh.png", import.meta.url).href,
        shin: new URL("./b/shin.png", import.meta.url).href,
      });
    case "c":
      return art({
        head: new URL("./c/head.png", import.meta.url).href,
        torso: new URL("./c/torso.png", import.meta.url).href,
        thigh: new URL("./c/thigh.png", import.meta.url).href,
        shin: new URL("./c/shin.png", import.meta.url).href,
      });
    default:
      return art({
        head: new URL("./a/head.png", import.meta.url).href,
        torso: new URL("./a/torso.png", import.meta.url).href,
        thigh: new URL("./a/thigh.png", import.meta.url).href,
        shin: new URL("./a/shin.png", import.meta.url).href,
      });
  }
}
