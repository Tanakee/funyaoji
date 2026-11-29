import type { SpritesheetData, Texture } from "pixi.js";
import { atlasLoader } from "./scenery-load.ts";
import stationAtlas from "./station-art/station.json";

export type StationArt = Partial<Record<keyof typeof stationAtlas.frames, Texture>>;

export const loadStationArt: () => Promise<{ frames: StationArt; release: () => void }> =
  atlasLoader(
    new URL("./station-art/station.webp", import.meta.url).href,
    stationAtlas as SpritesheetData,
    "駅",
  );
