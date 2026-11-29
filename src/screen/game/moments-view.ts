import { Container, Graphics, Sprite, Text, type Renderer } from "pixi.js";
import { canvasFonts } from "../../shared/fonts/fonts.ts";
import { BACKDROP_COLORS, goalPostTops, type BackdropFrame } from "./backdrop.ts";
import { TORSO_SIZE, type Pose } from "./body.ts";
import { SCREEN_LAYOUT } from "./layout.ts";
import {
  MOMENTS,
  sfxScale,
  type ImpactOutcome,
  type MomentFrame,
  type SfxStyle,
} from "./moments.ts";
import { GOAL_M } from "./sim.ts";
import { SPEECH } from "./speech.ts";
import { quadraticBezierPoint } from "./strings.ts";

// 色は docs/screens.md の「色・フォント・刷り」。紅はゴールテープだけに使う
const { ink, face, beni } = BACKDROP_COLORS;
const inkSoft = 0x3f5275;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
type Point = { x: number; y: number };
type RopePoint = Point & { prevX: number; prevY: number; length: number };
type Rope = RopePoint[];

function createRope(from: Point, control: Point, to: Point, half: number): Rope {
  const { points, stepS, kickX, kickY } = MOMENTS.tape;
  const rope: Rope = [];
  for (let i = 0; i < points; i++) {
    const progress = i / (points - 1);
    const { x, y } = quadraticBezierPoint(from, control, to, half + (0.5 - half) * progress);
    const prev = rope.at(-1);
    rope.push({
      x,
      y,
      prevX: x - kickX * progress * stepS,
      prevY: y - kickY * progress * stepS,
      length: prev ? Math.hypot(x - prev.x, y - prev.y) : 0,
    });
  }
  return rope;
}

function advanceRope(rope: Rope): void {
  const { damping, gravity, stepS, iterations } = MOMENTS.tape;
  for (let i = 1; i < rope.length; i++) {
    const p = rope[i]!;
    const { x, y } = p;
    p.x += (x - p.prevX) * damping;
    p.y += (y - p.prevY) * damping - gravity * stepS ** 2;
    p.prevX = x;
    p.prevY = y;
  }
  for (let pass = 0; pass < iterations; pass++) {
    for (let i = 1; i < rope.length; i++) {
      const a = rope[i - 1]!;
      const b = rope[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance === 0) continue;
      const correction = (1 - b.length / distance) / (i === 1 ? 1 : 2);
      b.x -= dx * correction;
      b.y -= dy * correction;
      if (i > 1) {
        a.x += dx * correction;
        a.y += dy * correction;
      }
    }
  }
}

function createTape() {
  const graphics = new Graphics();
  let ropes: [Rope, Rope] | undefined;
  let elapsedS = 0;
  let pendingS = 0;
  let lastPush: number | undefined;
  let lastSettledScale: number | undefined;

  function update(
    frame: BackdropFrame,
    torso: Pose,
    torsoFrontX: number,
    goal: boolean,
    dtSec: number,
  ): Point | undefined {
    const { ui, groundY, worldOriginX, pxPerM } = frame;
    const goalX = worldOriginX + GOAL_M * pxPerM;
    const [far, near] = goalPostTops(goalX, groundY, ui, pxPerM);
    graphics.position.set(far.x, far.y);
    graphics.scale.set(ui);
    const midX = (far.x + near.x) / 2;
    const push = torso.x + TORSO_SIZE.hw > GOAL_M ? Math.max(0, torsoFrontX - midX) / ui : 0;
    const control = {
      // 曲線の中点は制御点への距離の半分だけ動く。
      x: midX + 2 * push * ui,
      y: (far.y + near.y) / 2 + MOMENTS.tape.sag * ui,
    };
    const toWorld = (p: Point) => ({
      x: (p.x - worldOriginX) / pxPerM,
      y: (groundY - p.y) / pxPerM,
    });
    const localScale = pxPerM / ui;
    const farWorld = toWorld(far);
    const toLocal = (p: Point) => ({
      x: (p.x - farWorld.x) * localScale,
      y: (farWorld.y - p.y) * localScale,
    });
    let burst: Point | undefined;
    if (goal && !ropes) {
      const start = farWorld;
      const end = toWorld(near);
      const bend = toWorld(control);
      ropes = [createRope(start, bend, end, 0), createRope(start, bend, end, 1)];
      burst = quadraticBezierPoint(far, control, near, 0.5);
    }
    const { outlineWidth, width, stepS, settleS } = MOMENTS.tape;
    if (ropes) {
      const tops = [farWorld, toWorld(near)];
      ropes.forEach(([anchor], i) => Object.assign(anchor!, tops[i]));
      if (!burst && elapsedS < settleS) {
        elapsedS += dtSec;
        pendingS += dtSec;
        for (; pendingS >= stepS; pendingS -= stepS) {
          for (const rope of ropes) advanceRope(rope);
        }
      }
      const settle = Math.min(1, (elapsedS / settleS) ** 6);
      if (settle === 1 && lastSettledScale === localScale) return;
      if (settle === 1) lastSettledScale = localScale;
      graphics.clear();
      const halves = ropes.map((rope) => {
        const anchor = rope[0]!;
        let hungY = anchor.y;
        return rope.map((p) => {
          hungY -= p.length;
          return toLocal({ x: p.x + (anchor.x - p.x) * settle, y: p.y + (hungY - p.y) * settle });
        });
      });
      for (const [color, lineWidth] of [
        [ink, outlineWidth],
        [beni, width],
      ] as const) {
        for (const half of halves) {
          graphics.moveTo(half[0]!.x, half[0]!.y);
          for (let i = 1; i < half.length; i++) graphics.lineTo(half[i]!.x, half[i]!.y);
        }
        graphics.stroke({ color, width: lineWidth, cap: "round", join: "round" });
      }
    } else if (push !== lastPush) {
      lastPush = push;
      graphics.clear();
      const dx = (near.x - far.x) / ui;
      const dy = (near.y - far.y) / ui;
      for (const [color, lineWidth] of [
        [ink, outlineWidth],
        [beni, width],
      ] as const) {
        graphics
          .moveTo(0, 0)
          .quadraticCurveTo(dx / 2 + 2 * push, dy / 2 + MOMENTS.tape.sag, dx, dy)
          .stroke({ color, width: lineWidth, cap: "round" });
      }
    }
    return burst;
  }

  return {
    graphics,
    update,
    get cut() {
      return ropes !== undefined;
    },
    reset() {
      ropes = undefined;
      elapsedS = 0;
      pendingS = 0;
      lastPush = undefined;
      lastSettledScale = undefined;
    },
  };
}

function createConfetti(renderer: Renderer) {
  const settings = MOMENTS.confetti;
  const { width, height, border } = settings;
  const plain = new Graphics().rect(0, 0, width, height).fill(0xffffff);
  const edged = new Container();
  const surface = new Graphics().rect(0, 0, width, height).fill(0xffffff);
  surface.tint = face;
  edged.addChild(
    surface,
    new Graphics().rect(0, 0, width, height).stroke({ width: border, color: ink, alignment: 1 }),
  );
  const textures = [
    renderer.generateTexture({ target: plain }),
    renderer.generateTexture({ target: edged }),
  ];
  plain.destroy();
  edged.destroy({ children: true, context: true });

  const container = new Container();
  const pieces = Array.from({ length: settings.rain + settings.burst }, (_, i) => {
    const sprite = new Sprite({ texture: textures[i % 3 === 0 ? 1 : 0], anchor: 0.5 });
    if (i % 3 !== 0) sprite.tint = i % 3 === 1 ? ink : inkSoft;
    sprite.visible = false;
    container.addChild(sprite);
    return { sprite, x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0, phase: 0, size: 1 };
  });
  let startedAt: number | undefined;

  return {
    container,
    launch(point: Point, viewportWidth: number, ui: number, nowMs: number) {
      startedAt = nowMs;
      pieces.forEach((p, i) => {
        const rain = i < settings.rain;
        p.x = rain ? (Math.random() * viewportWidth) / ui : point.x / ui;
        p.y = rain ? -height - Math.random() * settings.rainSpread : point.y / ui;
        p.vx = (Math.random() - 0.5) * (rain ? settings.sway : settings.burstSpread);
        p.vy = (rain ? settings.rainSpeed : -settings.burstSpeed) * (0.6 + Math.random() * 0.8);
        p.angle = Math.random() * 2 * Math.PI;
        p.spin = (Math.random() - 0.5) * settings.flipSpeed;
        p.phase = Math.random() * 2 * Math.PI;
        p.size = 0.65 + Math.random() * 0.7;
        p.sprite.visible = true;
      });
    },
    update(nowMs: number, dtSec: number, screenHeight: number, ui: number) {
      if (startedAt === undefined) return;
      const age = (nowMs - startedAt) / 1000;
      if (age >= settings.lifeS) {
        this.reset();
        return;
      }
      const drag = Math.exp(-settings.drag * dtSec);
      for (const p of pieces) {
        if (!p.sprite.visible) continue;
        p.vx *= drag;
        p.vy = (p.vy + settings.gravity * dtSec) * drag;
        p.x += (p.vx + settings.sway * Math.sin(age * settings.flipSpeed + p.phase)) * dtSec;
        p.y += p.vy * dtSec;
        p.angle += p.spin * dtSec;
        p.sprite.position.set(p.x * ui, p.y * ui);
        p.sprite.rotation = p.angle;
        const size = p.size * ui;
        p.sprite.scale.set(size, size * Math.cos(age * settings.flipSpeed + p.phase));
        p.sprite.visible = p.y * ui < screenHeight + height * size;
      }
    },
    reset() {
      for (const { sprite } of pieces) sprite.visible = false;
      startedAt = undefined;
    },
    destroy() {
      container.destroy({ children: true });
      for (const texture of textures) texture.destroy(true);
    },
  };
}

function momentText(
  text: string,
  fontSize: number,
  color: number,
  stroke: number,
  strokeColor = face as number,
): Text {
  const { display } = canvasFonts();
  return new Text({
    text,
    resolution: SCREEN_LAYOUT.scaleRange[1] * (window.devicePixelRatio || 1),
    style: {
      fontFamily: display.family,
      fontSize,
      fontWeight: display.weight,
      fill: color,
      ...(stroke > 0
        ? { stroke: { color: strokeColor, width: stroke, join: "round" }, padding: stroke }
        : {}),
    },
  });
}

function createSfx(outcome: ImpactOutcome, style: SfxStyle) {
  const settings = MOMENTS.sfx;
  const container = new Container();
  const type = new Container();
  type.angle = style === "b" ? 0 : settings.degrees[outcome];
  const text = settings.text[outcome];
  const glyphs = (style === "c" ? Array.from(text) : [text]).map((value) => {
    const group = new Container();
    const label = momentText(value, settings.fontSize, ink, style === "b" ? 0 : settings.stroke);
    if (style !== "b") {
      const { x, y, alpha } = settings.offset;
      const shadow = momentText(value, settings.fontSize, inkSoft, settings.stroke, inkSoft);
      shadow.position.set(x, y);
      shadow.alpha = alpha;
      group.addChild(shadow);
    }
    group.addChild(label);
    return { group, width: label.width, height: label.height };
  });
  let x = 0;
  if (style === "b") {
    const { padding, tag, shadow, strokeWidth } = SPEECH;
    const w = glyphs[0]!.width + 2 * padding.x;
    const h = glyphs[0]!.height + 2 * padding.y;
    type.addChild(
      new Graphics()
        .roundRect(shadow.offset, shadow.offset, w, h, tag.radius)
        .fill({ color: ink, alpha: shadow.alpha })
        .roundRect(0, 0, w, h, tag.radius)
        .fill(face)
        .stroke({ color: ink, width: strokeWidth }),
    );
    x = padding.x;
  }
  for (const glyph of glyphs) {
    glyph.group.x = x;
    glyph.group.y = style === "b" ? SPEECH.padding.y : 0;
    // 1字ずつの Text は縁の余白を両側に持つので、そのぶん詰める
    x += glyph.width - (style === "c" ? 2 * settings.stroke : 0);
    type.addChild(glyph.group);
  }
  container.addChild(type);
  const { x: left, y: top, width, height } = container.getLocalBounds().rectangle;
  type.position.set(-left - width, -top - height);
  container.visible = false;

  return {
    container,
    update(elapsedMs: number, torso: Point, frame: BackdropFrame) {
      const { ui, width: viewportWidth, height: viewportHeight } = frame;
      const safeX = SCREEN_LAYOUT.safeX * ui;
      const safeY = SCREEN_LAYOUT.safeY * ui;
      const bottom = viewportHeight - SCREEN_LAYOUT.bandHeight * ui;
      const pop = sfxScale(elapsedMs);
      const jump = style === "c" ? settings.jumpPx : 0;
      const scale = Math.max(
        0,
        Math.min(ui * pop, (viewportWidth - 2 * safeX) / width, (bottom - safeY) / (height + jump)),
      );
      if (style === "c") {
        glyphs.forEach(({ group }, i) => {
          const elapsed = elapsedMs - (outcome === "sat" ? i * settings.staggerMs : 0);
          const progress = Math.min(1, Math.max(0, elapsed / settings.popMs));
          group.visible = elapsed >= 0;
          group.y = -jump * Math.sin(Math.PI * progress);
          group.alpha = Math.min(1, progress * 4 + 0.25);
        });
      }
      container.visible = scale > 0;
      container.scale.set(scale);
      container.position.set(
        Math.max(
          safeX + width * scale,
          Math.min(viewportWidth - safeX, torso.x - settings.gap * ui),
        ),
        Math.max(safeY + (height + jump) * scale, Math.min(bottom, torso.y - settings.gap * ui)),
      );
    },
  };
}

export const MOMENT_CHARS = Object.values(MOMENTS.sfx.text).join("") + MOMENTS.warning.text;

export function createMomentsView(
  renderer: Renderer,
  sfxStyle: SfxStyle = MOMENTS.sfx.defaultStyle,
) {
  const tape = createTape();
  const confetti = createConfetti(renderer);
  const overlay = new Container();
  const sfx = { fell: createSfx("fell", sfxStyle), sat: createSfx("sat", sfxStyle) };

  const warning = new Container();
  const bar = new Graphics();
  const { text, fontSize, stroke, width, height, gap } = MOMENTS.warning;
  const createWarningText = () => {
    const t = momentText(text, fontSize, ink, stroke);
    t.anchor.set(0.5, 1);
    t.y = -height;
    return t;
  };
  let warningText = createWarningText();
  warning.addChild(warningText, bar);
  warning.visible = false;
  overlay.addChild(warning, sfx.fell.container, sfx.sat.container);

  let lastRemaining: number | undefined;
  let shownSfx: string | undefined;
  return {
    tape: tape.graphics,
    /** テープが切れたか。切れたあとは、垂れたテープがおじさんに重ならないよう奥に描く */
    get tapeCut() {
      return tape.cut;
    },
    confetti: confetti.container,
    overlay,
    get sfx() {
      return shownSfx;
    },
    update(
      moment: MomentFrame,
      frame: BackdropFrame,
      torso: Pose,
      torsoScreen: Point,
      torsoFrontX: number,
      headTop: Point,
      dtSec: number,
    ) {
      const burst = tape.update(frame, torso, torsoFrontX, moment.goal, dtSec);
      if (burst) confetti.launch(burst, frame.width, frame.ui, moment.nowMs);
      confetti.update(moment.nowMs, burst ? 0 : dtSec, frame.height, frame.ui);

      const { alpha, remaining, angle } = moment.warning;
      warning.visible = alpha > 0;
      if (warning.visible) {
        warning.position.set(headTop.x, headTop.y - gap * frame.ui);
        warning.scale.set(frame.ui);
        warning.rotation = radians(angle);
        warning.alpha = alpha;
        if (remaining !== lastRemaining) {
          lastRemaining = remaining;
          bar
            .clear()
            .rect(-width / 2, -height, width, height)
            .fill(face)
            .stroke({ color: ink, width: 1, alignment: 1 });
          if (remaining > 0)
            bar.rect(-width / 2 + 1, -height + 1, (width - 2) * remaining, height - 2).fill(ink);
        }
      }

      const impact = moment.impact;
      const outcome = impact && impact.sfxMs >= 0 ? impact.outcome : undefined;
      if (outcome !== "fell") sfx.fell.container.visible = false;
      if (outcome !== "sat") sfx.sat.container.visible = false;
      shownSfx = undefined;
      if (impact && outcome) {
        sfx[impact.outcome].update(impact.sfxMs, torsoScreen, frame);
        if (sfx[impact.outcome].container.visible) shownSfx = MOMENTS.sfx.text[impact.outcome];
      }
    },
    /** フォントが待ちの3秒より遅れて届いたとき、擬音と「ヨロ…」の文字を届いたフォントで作り直す */
    rebuildTexts() {
      for (const outcome of ["fell", "sat"] as const) {
        const old = sfx[outcome].container;
        sfx[outcome] = createSfx(outcome, sfxStyle);
        overlay.addChildAt(sfx[outcome].container, overlay.getChildIndex(old));
        old.destroy({ children: true });
      }
      warningText.destroy();
      warningText = createWarningText();
      warning.addChildAt(warningText, 0);
    },
    reset() {
      tape.reset();
      confetti.reset();
      warning.visible = false;
      sfx.fell.container.visible = false;
      sfx.sat.container.visible = false;
      shownSfx = undefined;
    },
    destroy() {
      confetti.destroy();
      tape.graphics.destroy();
      overlay.destroy({ children: true, context: true });
    },
  };
}
