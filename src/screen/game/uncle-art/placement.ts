import type { PartPlacement } from "../art.ts";

// 画像の URL を持たないので、スマホの React の絵も PNG を抱えずに読める
export const UNCLE_PLACEMENT = {
  head: { width: 237 / 512, anchor: { x: 125.4 / 237, y: 114.5 / 243 } },
  torso: { width: 270 / 512, anchor: { x: 135.1 / 270, y: 195.9 / 444 } },
  thigh: { width: 140 / 512, anchor: { x: 74.5 / 140, y: 199.7 / 376 } },
  // 靴は、物理の足（すねの中心から x = -0.32〜+0.12、裏は y = -0.274）に合わせて、かかとを後ろに伸ばして描いてある
  shin: {
    width: 295 / 512,
    anchor: { x: 173.0 / 295, y: 149.7 / 293 },
    stringAt: { x: -0.32, y: -0.234 },
  },
} satisfies Record<string, PartPlacement>;
