// 野次が投げた玉入れの玉の絵（docs/screens.md の「玉入れの玉」）。紅白の布の玉を、世界の座標（m）で描く
import { Container, Graphics } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import { BALL, type BallPose } from "./ball.ts";

/** 投げた順に、紅と白を交互にする */
const BALL_COLORS = [BACKDROP_COLORS.beni, BACKDROP_COLORS.face] as const;

/** 1m あたりの描く単位。m のままの小さな半径では、円が角ばるので、cm で描いて縮める */
const CM = 100;

function drawBall(id: number): Graphics {
  const r = BALL.radiusM * CM;
  const g = new Graphics();
  g.scale.set(1 / CM);
  g.circle(0, 0, r)
    .fill(BALL_COLORS[id % BALL_COLORS.length])
    .stroke({ width: r * 0.16, color: BACKDROP_COLORS.ink });
  // 布を縫い合わせた筋。回るのが分かるように、中心を通らない線にする
  g.moveTo(-r * 0.7, r * 0.25)
    .quadraticCurveTo(0, -r * 0.35, r * 0.7, r * 0.25)
    .stroke({ width: r * 0.1, color: BACKDROP_COLORS.ink, alpha: 0.6 });
  return g;
}

export function createBallView() {
  const layer = new Container();
  const shown = new Map<number, Graphics>();
  return {
    layer,
    /** いまの玉に合わせる。無くなった玉は消す */
    update(balls: readonly BallPose[] | undefined): void {
      const alive = new Set<number>();
      for (const ball of balls ?? []) {
        alive.add(ball.id);
        let g = shown.get(ball.id);
        if (!g) {
          g = drawBall(ball.id);
          shown.set(ball.id, g);
          layer.addChild(g);
        }
        g.position.set(ball.x, ball.y);
        g.rotation = ball.rot;
      }
      for (const [id, g] of shown) {
        if (alive.has(id)) continue;
        g.destroy();
        shown.delete(id);
      }
    },
  };
}
