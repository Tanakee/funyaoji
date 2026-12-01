import type { UncleArt } from "../art.ts";
import { UNCLE_PLACEMENT } from "../uncle-art/placement.ts";

// AI の影の部位の絵（docs/screens.md の「AI の影」）。おじさんの部品の絵（uncle-art/）と同じ大きさと置き方で、
// 画像生成で作った。色を掛けないので、線の画像は無い
const { head, torso, thigh, shin } = UNCLE_PLACEMENT;

/** 影の絵（藍の一色刷り。淡い藍で塗り、輪郭と顔・はちまき・腹巻きの線を藍で引く） */
export function ghostArt(): UncleArt {
  return {
    head: { normal: { ...head, src: new URL("./head.png", import.meta.url).href } },
    torso: { ...torso, src: new URL("./torso.png", import.meta.url).href },
    thigh: { ...thigh, src: new URL("./thigh.png", import.meta.url).href },
    shin: { ...shin, src: new URL("./shin.png", import.meta.url).href },
  };
}
