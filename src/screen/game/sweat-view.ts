import { Container, Graphics } from "pixi.js";
import { SUPPORT, SweatDrops } from "./support.ts";

interface SweatFrame {
  head: { x: number; y: number; r: number };
  ui: number;
  dtSec: number;
  active: boolean;
}

export function createSweat() {
  const container = new Container();
  const drops = new SweatDrops();
  const { max, lifeS, fadeFraction, lengthR, artLength, artStroke } = SUPPORT.sweat;
  const headInUi = { x: 0, y: 0, r: 0 };
  const pool = Array.from({ length: max }, () => {
    // 先を頭へ向け、丸い方を進む向きにする
    const graphics = new Graphics()
      .moveTo(-artLength / 2, 0)
      .bezierCurveTo(0, -4, artLength / 2, -3, artLength / 2, 0)
      .bezierCurveTo(artLength / 2, 3, 0, 4, -artLength / 2, 0)
      .closePath()
      .fill(SUPPORT.paper)
      .stroke({ color: SUPPORT.ink, width: artStroke, join: "round" });
    graphics.visible = false;
    return container.addChild(graphics);
  });
  return {
    container,
    update({ head, ui, dtSec, active }: SweatFrame) {
      headInUi.x = head.x / ui;
      headInUi.y = head.y / ui;
      headInUi.r = head.r / ui;
      drops.update(dtSec, active, headInUi);
      container.scale.set(ui);
      const scale = (headInUi.r * lengthR) / artLength;
      for (let i = 0; i < pool.length; i++) {
        const graphics = pool[i]!;
        const drop = drops.drops[i];
        graphics.visible = drop !== undefined;
        if (!drop) continue;
        graphics.position.set(drop.x, drop.y);
        graphics.rotation = drop.angle;
        graphics.scale.set(scale);
        graphics.alpha = Math.min(1, (lifeS - drop.ageS) / (lifeS * fadeFraction));
      }
    },
    destroy() {
      container.destroy({ children: true });
    },
  };
}
