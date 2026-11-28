// 遠景の部品の画像（WebP のアトラス）を読む。読めなければ空を返し、遠景は Graphics の刷りで描く
import { Assets, Spritesheet, Texture, type SpritesheetData } from "pixi.js";
import atlas from "./scenery-art/scenery.json";
import { SCENERY_PIECES, type SceneryArt } from "./scenery.ts";

const ATLAS_IMAGE = new URL("./scenery-art/scenery.webp", import.meta.url).href;

export interface LoadedSceneryArt {
  art: SceneryArt;
  /** 焼いたあとに呼び、アトラスを GPU とメモリから外す */
  release: () => void;
}

export async function loadSceneryArt(): Promise<LoadedSceneryArt> {
  try {
    const texture = await Assets.load<Texture>(ATLAS_IMAGE);
    const sheet = new Spritesheet(texture, atlas as SpritesheetData);
    const frames = await sheet.parse();
    const art: SceneryArt = {};
    for (const piece of SCENERY_PIECES) {
      if (frames[piece]) art[piece] = frames[piece];
    }
    return {
      art,
      release: () => {
        sheet.destroy(false);
        void Assets.unload(ATLAS_IMAGE);
      },
    };
  } catch (error) {
    console.warn("遠景の画像を読み込めませんでした", error);
    return { art: {}, release: () => undefined };
  }
}
