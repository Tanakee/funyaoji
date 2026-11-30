import { Container, Graphics, type Text } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import type { stationMotion } from "./station-motion.ts";

export type StationLabel = (text: string, size: number, color: number, bold?: boolean) => Text;

export function createStationNotice(label: StationLabel) {
  const node = new Container({ visible: false });
  const paper = new Graphics();
  node.addChild(paper);
  let text: Text | undefined;
  const { face, ink } = BACKDROP_COLORS;

  function layout(): void {
    if (!text) return;
    const w = text.width + 28;
    const h = text.height + 16;
    paper
      .clear()
      .roundRect(-w / 2 + 5, 5, w, h, 6)
      .fill({ color: ink, alpha: 0.25 })
      .roundRect(-w / 2, 0, w, h, 6)
      .fill(face)
      .stroke({ color: ink, width: 3 });
  }

  return {
    node,
    /** x・y は札の上の端の中央（px）。scale は札の大きさ */
    update(
      { notice, noticeAgeMs }: ReturnType<typeof stationMotion>,
      { x, y, scale }: { x: number; y: number; scale: number },
    ) {
      node.visible = notice !== undefined;
      if (notice === undefined) return;
      if (text?.text !== notice) {
        text?.destroy();
        text = label(notice, 25, ink, true);
        text.style.align = "center";
        text.anchor.set(0.5, 0);
        text.y = 8;
        node.addChild(text);
        layout();
      }
      const t = Math.min(1, noticeAgeMs / 200);
      const bounce = 1 - 0.15 * (1 - t) ** 2 * Math.cos(2 * Math.PI * t);
      node.position.set(x, y);
      node.scale.set(scale * bounce);
    },
    rebuildText() {
      if (!text) return;
      text.onViewUpdate();
      layout();
    },
  };
}
