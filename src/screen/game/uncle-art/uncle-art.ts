import type { UncleArt } from "../art.ts";
import { UNCLE_PLACEMENT } from "./placement.ts";

// どれも右向きで、512 px/m で書き出した。ももとすねの src は、担当の人の色を掛けるので、色を出す所を白で描いてある
const { head, torso, thigh, shin } = UNCLE_PLACEMENT;

export const UNCLE_ART = {
  head: {
    normal: { ...head, src: new URL("./head-normal.png", import.meta.url).href },
    strain: { ...head, src: new URL("./head-strain.png", import.meta.url).href },
    goal: { ...head, src: new URL("./head-goal.png", import.meta.url).href },
    fell: { ...head, src: new URL("./head-fell.png", import.meta.url).href },
  },
  torso: { ...torso, src: new URL("./torso.png", import.meta.url).href },
  thigh: {
    ...thigh,
    src: new URL("./thigh.png", import.meta.url).href,
    lines: new URL("./thigh-lines.png", import.meta.url).href,
  },
  shin: {
    ...shin,
    src: new URL("./shin.png", import.meta.url).href,
    lines: new URL("./shin-lines.png", import.meta.url).href,
  },
} satisfies UncleArt;
