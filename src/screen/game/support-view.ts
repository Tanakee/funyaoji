import { Container, Graphics, type ColorSource, type PointData, type Text } from "pixi.js";
import {
  createFallingString,
  DEFAULT_SUPPORT_STYLE,
  stepFallingString,
  SUPPORT,
  type SupportState,
  type SupportStyle,
} from "./support.ts";

type MakeLabel = (text: string, size: number, color: ColorSource, bold?: boolean) => Text;

interface SupportFrame {
  shoulder: PointData;
  /** 上の端の x（画面の px）。手と同じく、カメラにも揺れにも付いて動かない */
  topX: number;
  height: number;
  ui: number;
  dtSec: number;
}

function trace(graphics: Graphics, points: readonly PointData[]): void {
  graphics.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) graphics.lineTo(points[i]!.x, points[i]!.y);
}

function traceDashes(graphics: Graphics, points: readonly PointData[], dash: number, gap: number) {
  let remaining = dash;
  let drawing = true;
  graphics.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    // 折れ目を越えても、破線の間隔はそのままにする
    for (let along = 0; along < length;) {
      const step = Math.min(remaining, length - along);
      along += step;
      const x = a.x + dx * (along / length);
      const y = a.y + dy * (along / length);
      if (drawing) graphics.lineTo(x, y);
      else graphics.moveTo(x, y);
      remaining -= step;
      if (remaining === 0) {
        drawing = !drawing;
        remaining = drawing ? dash : gap;
      }
    }
  }
}

export function createSupportString(label: MakeLabel, style: SupportStyle = DEFAULT_SUPPORT_STYLE) {
  const container = new Container();
  const upper = new Graphics();
  const falling = new Graphics();
  const { cut, ink, paper, ringStroke, topY, show, hideS } = SUPPORT;
  const settings = SUPPORT.styles[style];

  function makeSnapText(): Text {
    const text = label(cut.text, cut.fontSize, ink, true);
    text.style.stroke = { color: paper, width: cut.textStroke, join: "round" };
    text.anchor.set(0.5);
    text.angle = cut.textAngleDeg;
    text.visible = false;
    return text;
  }

  let snapText = makeSnapText();
  container.addChild(upper, falling, snapText);

  let state: SupportState = "none";
  let retracted = false;
  let shown = false;
  let progress = 0;
  let transitionFrom = 0;
  let transitionS: number = hideS;
  const top = { x: 0, y: topY };
  const end: PointData = { x: 0, y: topY };
  const line = [top, end];
  const snap = { x: 0, y: 0 };
  let rope: ReturnType<typeof createFallingString> | undefined;
  let cutAgeS = 0;
  let pendingS = 0;

  function updateShown(): void {
    const nextShown = state === "attached" && !retracted;
    if (shown === nextShown) return;
    transitionFrom = progress;
    transitionS = 0;
    shown = nextShown;
  }

  function drawLine(graphics: Graphics, points: readonly PointData[]): void {
    if ("outlineWidth" in settings) {
      trace(graphics, points);
      graphics.stroke({
        color: ink,
        width: settings.outlineWidth,
        alpha: settings.outlineAlpha,
        cap: "round",
        join: "round",
      });
    }

    if ("dash" in settings) traceDashes(graphics, points, settings.dash, settings.gap);
    else trace(graphics, points);
    graphics.stroke({
      color: settings.color,
      width: settings.width,
      alpha: settings.alpha,
      cap: "round",
      join: "round",
    });
  }

  function drawRing(graphics: Graphics, point: PointData): void {
    graphics
      .circle(point.x, point.y, settings.ringR)
      .fill(paper)
      .stroke({ color: ink, width: ringStroke });
  }

  function updateCut(shoulderX: number, shoulderY: number, height: number, dtSec: number): void {
    if (!rope) {
      snap.x = top.x + (shoulderX - top.x) * cut.snapAt;
      snap.y = top.y + (shoulderY - top.y) * cut.snapAt;
      rope = createFallingString(snap, { x: shoulderX, y: shoulderY });
    } else if (cutAgeS < cut.lifeS) {
      const elapsed = Math.min(dtSec, cut.lifeS - cutAgeS);
      cutAgeS += elapsed;
      pendingS += elapsed;
      for (; pendingS >= cut.stepS; pendingS -= cut.stepS) {
        rope = stepFallingString(rope, cut.stepS);
      }
    }

    if (cutAgeS < cut.recoilS) {
      const remaining = (1 - cutAgeS / cut.recoilS) ** 3;
      end.x = top.x + (snap.x - top.x) * remaining;
      end.y = cut.recoilY + (snap.y - cut.recoilY) * remaining;
      drawLine(upper, line);
    }
    if (cutAgeS < cut.lifeS && rope.some((point) => point.y <= height)) {
      falling.alpha = Math.min(1, (cut.lifeS - cutAgeS) / cut.fadeS);
      drawLine(falling, rope);
      drawRing(falling, rope[rope.length - 1]!);
    }
    snapText.visible = cutAgeS < cut.textLifeS;
    if (snapText.visible) {
      snapText.position.set(snap.x + cut.textOffsetX, snap.y);
      snapText.scale.set(1 + (cut.textScale - 1) * Math.max(0, 1 - cutAgeS / cut.popS));
      snapText.alpha = Math.min(1, (cut.textLifeS - cutAgeS) / (cut.textLifeS - cut.popS));
    }
  }

  return {
    container,
    get state() {
      return state;
    },
    setState(next: SupportState) {
      if (state === next) return;
      // 切れた糸は次へ持ち越さない
      if (state === "cut" || next === "cut") {
        rope = undefined;
        cutAgeS = 0;
        pendingS = 0;
        progress = 0;
      }
      state = next;
      updateShown();
    },
    setRetracted(next: boolean) {
      if (retracted === next) return;
      retracted = next;
      updateShown();
    },
    update({ shoulder, topX, height, ui, dtSec }: SupportFrame) {
      container.scale.set(ui);
      upper.clear();
      falling.clear();
      snapText.visible = false;
      const shoulderX = shoulder.x / ui;
      const shoulderY = shoulder.y / ui;

      if (state === "cut") {
        updateCut(shoulderX, shoulderY, height / ui, dtSec);
        return;
      }
      top.x = topX / ui;
      const duration = shown ? show.durationS : hideS;
      transitionS = Math.min(duration, transitionS + dtSec);
      const t = transitionS / duration;
      const eased = shown
        ? 1 + (show.overshoot + 1) * (t - 1) ** 3 + show.overshoot * (t - 1) ** 2
        : t ** 2;
      progress = transitionFrom + ((shown ? 1 : 0) - transitionFrom) * eased;
      if (progress === 0) return;

      end.x = top.x + (shoulderX - top.x) * progress;
      end.y = top.y + (shoulderY - top.y) * progress;
      drawLine(upper, line);
      drawRing(upper, end);
    },
    rebuildTexts() {
      const text = makeSnapText();
      text.position.copyFrom(snapText.position);
      text.scale.copyFrom(snapText.scale);
      text.alpha = snapText.alpha;
      text.visible = snapText.visible;
      snapText.destroy();
      snapText = container.addChild(text);
    },
    destroy() {
      container.destroy({ children: true });
    },
  };
}
