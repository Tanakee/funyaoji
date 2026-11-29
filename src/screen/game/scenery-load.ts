// 校庭の部品と、観客の表情のアトラスを読む
import { Assets, Spritesheet, Texture, type SpritesheetData } from "pixi.js";
import crowdAtlas from "./scenery-art/crowd.json";
import sceneryAtlas from "./scenery-art/scenery.json";
import { SCENERY_PIECES, type CrowdPiece, type SceneryArt } from "./scenery.ts";
import type { CrowdMood } from "./scenery-motion.ts";

export type CrowdArt = Record<CrowdPiece, Record<CrowdMood, Texture>>;

export interface LoadedSceneryArt {
  art: SceneryArt;
  crowd?: CrowdArt;
  /** 焼いたあとに部品のアトラスを外す */
  release: () => void;
  /** 観客の Sprite を破棄したあとに観客のアトラスを外す */
  releaseCrowd: () => void;
}

const noop = () => undefined;

export function atlasLoader(url: string, data: SpritesheetData, name = "校庭") {
  let users = 0;
  let loading: Promise<Spritesheet | undefined> | undefined;
  let unloading = Promise.resolve();

  async function load(): Promise<Spritesheet | undefined> {
    let texture: Texture | undefined;
    let sheet: Spritesheet | undefined;
    try {
      texture = await Assets.load<Texture>(url);
      sheet = new Spritesheet(texture, data);
      await sheet.parse();
      return sheet;
    } catch (error) {
      console.warn(`${name}のアトラスを読み込めませんでした`, error);
      sheet?.destroy(false);
      if (texture) await unload();
      return undefined;
    }
  }

  function unload(): Promise<void> {
    return Assets.unload(url).catch((error: unknown) => {
      console.warn(`${name}のアトラスを解放できませんでした`, error);
    });
  }

  return async () => {
    // 背景が複数ある間は、最後の利用先が解放するまで画像を残す
    users++;
    loading ??= unloading.then(load);
    const sheet = await loading;
    const release = () => {
      if (--users !== 0) return;
      loading = undefined;
      if (sheet) {
        sheet.destroy(false);
        unloading = unload();
      }
    };
    return { frames: sheet?.textures ?? {}, release };
  };
}

const loadSceneryAtlas = atlasLoader(
  new URL("./scenery-art/scenery.webp", import.meta.url).href,
  sceneryAtlas as SpritesheetData,
);
const loadCrowdAtlas = atlasLoader(
  new URL("./scenery-art/crowd.webp", import.meta.url).href,
  crowdAtlas as SpritesheetData,
);

export async function loadSceneryArt(): Promise<LoadedSceneryArt> {
  const [scenery, crowdSheet] = await Promise.all([loadSceneryAtlas(), loadCrowdAtlas()]);
  const art: SceneryArt = {};
  for (const piece of SCENERY_PIECES) {
    if (scenery.frames[piece]) art[piece] = scenery.frames[piece];
  }
  const { crowdAIdle, crowdACheer, crowdADismay, crowdBIdle, crowdBCheer, crowdBDismay } =
    crowdSheet.frames;
  if (crowdAIdle && crowdACheer && crowdADismay && crowdBIdle && crowdBCheer && crowdBDismay) {
    return {
      art,
      crowd: {
        crowdA: { idle: crowdAIdle, cheer: crowdACheer, dismay: crowdADismay },
        crowdB: { idle: crowdBIdle, cheer: crowdBCheer, dismay: crowdBDismay },
      },
      release: scenery.release,
      releaseCrowd: crowdSheet.release,
    };
  }
  crowdSheet.release();
  return { art, release: scenery.release, releaseCrowd: noop };
}
