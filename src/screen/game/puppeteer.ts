import {
  Container,
  Graphics,
  MeshRope,
  Rectangle,
  Sprite,
  type ColorSource,
  type PointData,
  type Renderer,
  type Text,
} from "pixi.js";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import type { Joint } from "../../shared/messages.ts";
import { loadHandArt, type HandArt, type HandFrame, type PlacedImage } from "./hands.ts";
import {
  DEFAULT_STRING_STYLE,
  handPull,
  quadraticBezierPoint,
  STRING_STYLES,
  type StringStyle,
} from "./strings.ts";
import type { Seats, SeatView } from "./types.ts";

/** 手首の x（画面の中央から、1280×720 での px） */
const WRIST_X: Record<Joint, number> = {
  leftKnee: -250,
  leftHip: -170,
  rightKnee: -15,
  rightHip: 65,
};
const WRIST_Y = 60;
const HIDDEN_Y = -190;
const MAX_LIFT = 26;
const INK = 0x1f3a68;
const PAPER = 0xfbf8f0;
const ROPE_POINTS = 24;
const TAG_GAP = 4;
const TAG_HEIGHT = 24;

/** 少し行き過ぎて戻る */
function easeOutBack(t: number): number {
  const overshoot = 1.4;
  return 1 + (overshoot + 1) * (t - 1) ** 3 + overshoot * (t - 1) ** 2;
}

type MakeLabel = (text: string, size: number, color: ColorSource, bold?: boolean) => Text;

function placeImage(sprite: Sprite, image: PlacedImage, mirror: number): void {
  sprite.scale.set(image.scale * mirror, image.scale);
  sprite.position.set(-image.origin.x * sprite.scale.x, -image.origin.y * sprite.scale.y);
}

function makeHand(art: HandArt, joint: Joint, x: number, label: MakeLabel) {
  const display = JOINT_DISPLAY[joint];
  const color = Number.parseInt(display.color.slice(1), 16);
  const mirror = joint === "leftKnee" || joint === "leftHip" ? 1 : -1;
  const root = new Container();
  root.visible = false;
  const image = new Sprite(art.idle.texture);
  placeImage(image, art.idle, mirror);
  root.addChild(image);
  if (art.sleeve) {
    const sleeve = new Sprite(art.sleeve.texture);
    placeImage(sleeve, art.sleeve, mirror);
    root.addChild(sleeve);
  }
  const band = new Sprite(art.band.texture);
  placeImage(band, art.band, mirror);
  band.tint = color;
  root.addChild(band);

  const tag = new Container();
  tag.y = -art.bandTop - TAG_GAP - TAG_HEIGHT / 2;
  const tagBackground = new Graphics();
  tag.addChild(tagBackground);
  root.addChild(tag);
  let text: Text;
  let seat: SeatView | undefined;
  let frame = art.idle;
  let pull = { amount: 0, pulled: false };
  let seatShown = false;
  let retracted = false;
  let shown = false;
  let offset = HIDDEN_Y;
  let transitionFrom = HIDDEN_Y;
  let elapsed = 0.3;
  let alpha = 0;

  function setLabels(force = false) {
    const state = seat?.state;
    const detail = state?.kind === "reserved" ? `あと${state.remainingSec}秒` : (seat?.key ?? "");
    const name = seat?.showName === true ? display.name : "";
    const next = [name, detail].filter((part) => part !== "").join(" ");
    tag.visible = next !== "";
    if (!force && text.text === next) return;
    text.text = next;
    if (!tag.visible) return;
    const filled = detail === "";
    text.style.fill = filled ? display.textOnColor : INK;
    const width = Math.ceil(text.width) + 14;
    tagBackground
      .clear()
      .roundRect(-width / 2, -TAG_HEIGHT / 2, width, TAG_HEIGHT, TAG_HEIGHT / 2)
      .fill(filled ? color : PAPER)
      .stroke({ color: INK, width: 1.5 });
  }

  function rebuildTexts() {
    text?.destroy();
    text = label("", 16, INK, true);
    text.anchor.set(0.5);
    tag.addChild(text);
    setLabels(true);
  }
  rebuildTexts();

  function updateShown() {
    const nextShown = seatShown && !retracted;
    if (shown !== nextShown) {
      transitionFrom = offset;
      elapsed = 0;
      shown = nextShown;
    }
  }

  function setSeat(next: SeatView) {
    seat = next;
    seatShown = next.state.kind !== "empty" || next.key !== undefined;
    updateShown();
    if (seatShown) alpha = next.state.kind === "joined" ? (next.state.active ? 1 : 0.4) : 0.5;
    setLabels();
  }

  function update(input: number, dtSec: number) {
    const duration = shown ? 0.5 : 0.3;
    elapsed = Math.min(duration, elapsed + dtSec);
    const t = elapsed / duration;
    if (shown) {
      offset = transitionFrom * (1 - easeOutBack(t));
    } else {
      offset = transitionFrom + (HIDDEN_Y - transitionFrom) * t ** 2;
    }

    root.visible = shown || t < 1;
    if (root.visible) {
      pull = handPull(pull, input, dtSec);
      const nextFrame: HandFrame = pull.pulled ? art.pull : art.idle;
      if (frame !== nextFrame) {
        frame = nextFrame;
        image.texture = frame.texture;
        placeImage(image, frame, mirror);
      }
    } else {
      pull = { amount: 0, pulled: false };
    }
    root.position.set(x, WRIST_Y + offset - MAX_LIFT * pull.amount);
    root.alpha = alpha;
  }

  const fingertip = { x: 0, y: 0 };
  return {
    root,
    setSeat,
    setRetracted(next: boolean) {
      retracted = next;
      updateShown();
    },
    update,
    rebuildTexts,
    get stringAlpha() {
      return seatShown ? alpha : 0;
    },
    get retractAmount() {
      return retracted ? Math.min(1, Math.max(0, offset / HIDDEN_Y)) : 0;
    },
    get fingertip() {
      fingertip.x = root.x + (frame.fingertip.x - frame.origin.x) * image.scale.x;
      fingertip.y = root.y + (frame.fingertip.y - frame.origin.y) * image.scale.y;
      return fingertip;
    },
  };
}

function createRope(renderer: Renderer, color: string, root: Container) {
  // MeshRope は太さ（テクスチャの高さ × textureScale）の長さごとに模様を繰り返す。
  // 8px 四方の模様を textureScale 0.5 で縮め、太さ 4px の糸にする
  const pattern = new Graphics()
    .rect(0, 0, 8, 1.5)
    .rect(0, 6.5, 8, 1.5)
    .fill({ color: INK, alpha: 0.85 })
    .rect(0, 1.5, 8, 5)
    .fill(color)
    .rect(5, 1.5, 3, 5)
    .fill({ color: 0xffffff, alpha: 0.35 })
    .moveTo(0, 1.5)
    .lineTo(5, 6.5)
    .stroke({ color: INK, width: 1.2, alpha: 0.7 });
  const texture = renderer.generateTexture({
    target: pattern,
    frame: new Rectangle(0, 0, 8, 8),
    resolution: 2,
  });
  pattern.destroy();
  const points = Array.from({ length: ROPE_POINTS }, (_, x) => ({ x, y: 0 }));
  const rope = new MeshRope({ points, texture, textureScale: 0.5 });
  root.addChild(rope);
  return {
    update(start: PointData, control: PointData, end: PointData, alpha: number) {
      rope.alpha = alpha;
      points.forEach((point, i) => {
        quadraticBezierPoint(start, control, end, i / (ROPE_POINTS - 1), point);
      });
    },
    destroy() {
      const geometry = rope.geometry;
      rope.destroy();
      geometry.destroy(true);
      texture.destroy(true);
    },
  };
}

function createThinString(style: "a" | "b", color: string, root: Container) {
  const line = new Graphics();
  root.addChild(line);
  const bead = (radius: number, width: number) =>
    new Graphics().circle(0, 0, radius).fill(color).stroke({ color: INK, width });
  const knot = style === "a" ? bead(4, 1.5) : undefined;
  if (knot) root.addChild(knot);
  const dots = style === "b" ? Array.from({ length: 3 }, () => bead(2.6, 1)) : [];
  for (const dot of dots) root.addChild(dot);

  let phase = 0;
  let previous: number[] | undefined;
  const point = { x: 0, y: 0 };
  return {
    update(
      start: PointData,
      control: PointData,
      end: PointData,
      alpha: number,
      glow: number,
      dtSec: number,
    ) {
      const values = [start.x, start.y, control.x, control.y, end.x, end.y, alpha];
      const last = previous;
      if (!last || values.some((v, i) => Math.abs(v - last[i]) >= (i === 6 ? 0.01 : 0.2))) {
        previous = values;
        const stroke = (width: number, color: ColorSource, alpha: number) => {
          line
            .moveTo(start.x, start.y)
            .quadraticCurveTo(control.x, control.y, end.x, end.y)
            .stroke({ width, color, alpha, cap: "round" });
        };
        line.clear();
        stroke(3, INK, 0.3);
        stroke(1.6, color, alpha);
      }

      knot?.position.copyFrom(end);
      if (glow > 0) phase = (phase + dtSec * 1.6) % 1;
      dots.forEach((dot, i) => {
        dot.visible = glow > 0;
        if (!dot.visible) return;
        dot.alpha = glow;
        dot.position.copyFrom(
          quadraticBezierPoint(start, control, end, (phase + i / 3) % 1, point),
        );
      });
    },
  };
}

function makeString(renderer: Renderer, joint: Joint, style: StringStyle) {
  const root = new Container();
  root.visible = false;
  const { color } = JOINT_DISPLAY[joint];
  const rope = style === "c" ? createRope(renderer, color, root) : undefined;
  const thin = style === "a" || style === "b" ? createThinString(style, color, root) : undefined;
  const { baseAlpha, glowAlpha } = STRING_STYLES[style];
  const control = { x: 0, y: 0 };
  return {
    root,
    update(
      start: PointData,
      end: PointData,
      tension: number,
      seatAlpha: number,
      glow: number,
      dtSec: number,
    ) {
      root.visible = seatAlpha > 0;
      if (!root.visible) return;
      root.alpha = seatAlpha;
      const slack = 1 - Math.min(1, Math.max(0, tension));
      control.x = (start.x + end.x) / 2 + slack * (end.x < start.x ? 84 : -84);
      control.y = (start.y + end.y) / 2 + slack * 68;
      const alpha = baseAlpha + glowAlpha * glow;
      rope?.update(start, control, end, alpha);
      thin?.update(start, control, end, alpha, glow, dtSec);
    },
    destroy() {
      rope?.destroy();
      root.destroy({ children: true, context: true });
    },
  };
}

export async function createPuppeteer(
  renderer: Renderer,
  label: MakeLabel,
  style: StringStyle = DEFAULT_STRING_STYLE,
) {
  const art = await loadHandArt(renderer);
  const back = new Container();
  const front = new Container();
  const hands = new Container();
  const strings = style === "a" ? front : back;
  const puppets = new Map(
    SEATS.map((joint) => {
      const hand = makeHand(art, joint, WRIST_X[joint], label);
      const string = makeString(renderer, joint, style);
      hands.addChild(hand.root);
      strings.addChild(string.root);
      return [joint, { hand, string }];
    }),
  );
  return {
    back,
    front,
    hands,
    setSeats(seats: Seats) {
      for (const [joint, { hand }] of puppets) hand.setSeat(seats[joint]);
    },
    setRetracted(retracted: boolean) {
      for (const { hand } of puppets.values()) hand.setRetracted(retracted);
    },
    layout(centerX: number, ui: number) {
      for (const layer of [back, front, hands]) {
        layer.position.set(centerX, 0);
        layer.scale.set(ui);
      }
    },
    update(joint: Joint, end: PointData, input: number, glow: number, dtSec: number) {
      const puppet = puppets.get(joint);
      if (!puppet) return;
      const { hand, string } = puppet;
      hand.update(input, dtSec);
      const tension = Math.max(input, hand.retractAmount);
      string.update(hand.fingertip, end, tension, hand.stringAlpha, glow, dtSec);
    },
    rebuildTexts() {
      for (const { hand } of puppets.values()) hand.rebuildTexts();
    },
    destroy() {
      for (const { string } of puppets.values()) string.destroy();
      back.destroy();
      front.destroy();
      hands.destroy({ children: true, context: true, style: true });
      art.destroy();
    },
  };
}
