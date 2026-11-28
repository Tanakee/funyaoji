import type { PartPlacement } from "../art.ts";

// 画像の URL を持たないので、スマホの React の絵も PNG を抱えずに読める
export const UNCLE_PLACEMENT = {
  head: { width: 237 / 512, anchor: { x: 125.4 / 237, y: 114.5 / 243 } },
  torso: { width: 270 / 512, anchor: { x: 135.1 / 270, y: 195.9 / 444 } },
  thigh: { width: 140 / 512, anchor: { x: 74.5 / 140, y: 199.7 / 376 } },
  shin: {
    width: 173 / 512,
    anchor: { x: 51.0 / 173, y: 143.6 / 293 },
    stringAt: { x: -0.0624, y: -0.2491 },
  },
} satisfies Record<string, PartPlacement>;
