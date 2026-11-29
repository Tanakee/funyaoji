// 駅の縁石と階段。当たり判定の上端から、画面の手前だけに奥行きを付ける
import { Container, Graphics, type Text } from "pixi.js";
import { BACKDROP_COLORS } from "./backdrop.ts";
import { landmarks, stepOutline, type Block } from "./course.ts";
import { COURSE_ART, type CourseView } from "./course-view.ts";

const CM = 100;
const { face, ink, inkSoft } = BACKDROP_COLORS;
const { lean, beamDepthM, matDepthM, signDepthPx, signFontSize, dotPitch, dotRadius } = COURSE_ART;

const touches = (left: Block, right: Block) => Math.abs(left.x + left.width - right.x) < 1e-9;

/** 両隣に接する段が無い、1つだけの段。駅では縁石（段差）に描き、続いた段は階段に描く */
function isSill(step: Block, steps: readonly Block[]): boolean {
  return !steps.some((other) => other !== step && (touches(other, step) || touches(step, other)));
}

function drawStep(
  art: Graphics,
  course: readonly Block[],
  step: Block,
  previousHeight: number,
  sill: boolean,
): void {
  const w = step.width * CM;
  const h = step.height * CM;
  const depth = (sill ? beamDepthM : matDepthM) * CM;
  const dx = depth * lean;
  const outline = stepOutline(course, step).map(([x, y]) => [x * CM, y * CM] as const);
  const topEdges = outline
    .map((a, i) => ({ a, b: outline[(i + 1) % outline.length]! }))
    .filter(({ a, b }) => a[0] > b[0]);

  for (const {
    a: [ax, ay],
    b: [bx, by],
  } of topEdges) {
    art.poly([ax, ay, bx, by, bx + dx, by - depth, ax + dx, ay - depth]).fill(face);
    // 段差の上と斜めの面に網点を入れる
    if (sill) {
      for (let row = 1; (row * dotPitch) / 2 < depth - dotRadius; row++) {
        const d = (row * dotPitch) / 2;
        const shift = row % 2 === 0 ? 2 : 2 + dotPitch / 2;
        for (let offset = shift; offset < ax - bx - dotRadius; offset += dotPitch) {
          const y = by + ((ay - by) * offset) / (ax - bx);
          art.circle(bx + offset + d * lean, y - d, dotRadius);
        }
      }
      art.fill({ color: ink, alpha: 0.4 });
    }
  }

  const [x, leftY] = outline.at(-1)!;
  const exposedFrom = previousHeight * CM;
  if (x === outline[0]![0] && leftY > exposedFrom) {
    art
      .poly([x, exposedFrom, x, leftY, x + dx, leftY - depth, x + dx, exposedFrom - depth])
      .fill(inkSoft);
  }
  art.poly(outline.flatMap(([x, y]) => [x + dx, y - depth])).fill(inkSoft);
  if (!sill) {
    // 点を面の内側に収め、隣の段との継ぎ目からはみ出さないようにする
    const slopes = topEdges.filter(({ a, b }) => a[1] !== b[1]);
    for (let row = 0; (row * dotPitch) / 2 + 2 < h - dotRadius; row++) {
      const y = 2 + (row * dotPitch) / 2;
      const shift = row % 2 === 0 ? 0 : dotPitch / 2;
      for (let offset = 2 + shift; offset < w - dotRadius; offset += dotPitch) {
        const cx = outline[0]![0] + offset;
        const inside = slopes.every(({ a: [ax, ay], b: [bx, by] }) => {
          const cross = (bx - ax) * (y - ay) - (by - ay) * (cx - ax);
          return cross >= dotRadius * Math.hypot(bx - ax, by - ay);
        });
        if (inside) art.circle(cx + dx, y - depth, dotRadius);
      }
    }
    art.fill({ color: ink, alpha: 0.6 });
  }
  for (const { a, b } of topEdges) {
    art.moveTo(...a).lineTo(...b);
  }
  art.stroke({ width: 0.7, color: ink });
}

export function createStationCourseView(
  label: (text: string, size: number, color: number, bold?: boolean) => Text,
): Pick<CourseView, "art" | "signs" | "setCourse" | "layout" | "rebuildTexts"> {
  const art = new Graphics();
  art.scale.set(1 / CM);
  const signs = new Container();
  let marks: { name: string; x: number }[] = [];

  function buildSigns(): void {
    for (const child of signs.removeChildren()) child.destroy({ children: true });
    for (const { name } of marks) {
      const text = label(name, signFontSize, ink, true);
      text.anchor.set(0.5);
      const w = text.width + 14;
      const h = text.height + 4;
      const paper = new Graphics()
        .roundRect(-w / 2 + 3, -h / 2 + 3, w, h, 4)
        .fill({ color: ink, alpha: 0.25 })
        .roundRect(-w / 2, -h / 2, w, h, 4)
        .fill(face)
        .stroke({ width: 2, color: ink });
      const sign = new Container();
      sign.addChild(paper, text);
      signs.addChild(sign);
    }
  }

  return {
    art,
    signs,
    setCourse(blocks) {
      art.clear();
      const steps = blocks.filter((block) => block.kind === "step").sort((a, b) => b.x - a.x);
      // 奥にある右の段から描き、接する段があれば左の面は高低差だけを出す
      for (const [i, step] of steps.entries()) {
        const previous = steps[i + 1];
        drawStep(
          art,
          blocks,
          step,
          previous && touches(previous, step) ? previous.height : 0,
          isSill(step, steps),
        );
      }
      const sills = steps.filter((step) => isSill(step, steps));
      marks = [
        ...sills.map((step) => ({ name: "段差", x: step.x + step.width / 2 })),
        ...landmarks(steps.filter((step) => !sills.includes(step))),
      ];
      buildSigns();
    },
    layout({ screenX, groundY, ui }) {
      const depth = signDepthPx * ui;
      for (const [i, mark] of marks.entries()) {
        const sign = signs.children[i]!;
        sign.scale.set(ui);
        sign.position.set(screenX(mark.x) + depth * lean, groundY + depth);
      }
    },
    rebuildTexts: buildSigns,
  };
}
