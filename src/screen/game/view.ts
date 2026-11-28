// PixiJS の描画。SimState と関節の入力を読んで描くだけで、物理にも Rapier にも触れない
import {
  Application,
  BitmapFont,
  BitmapText,
  CanvasTextMetrics,
  Container,
  Graphics,
  Sprite,
  Text,
  type ColorSource,
} from "pixi.js";
import { canvasFonts, fontsReady } from "../../shared/fonts/fonts.ts";
import { JOINT_DISPLAY, SEATS } from "../../shared/joints.ts";
import { loadUncleArt, type LoadedImage } from "./art-load.ts";
import {
  imagePointInPart,
  imageTransform,
  type ArtSlot,
  type Expression,
  type UncleArt,
} from "./art.ts";
import { BACKDROP_COLORS, createBackdrop } from "./backdrop.ts";
import {
  INITIAL_POSES,
  PART_NAMES,
  PART_SHAPES,
  STRING_ANCHORS,
  TORSO_SIZE,
  type PartName,
  type ShapeSpec,
} from "./body.ts";
import { formatDistance, formatTime } from "./format.ts";
import { createHowtoLabels } from "./howto-labels.ts";
import { CAMERA, Camera, type Scene } from "./camera.ts";
import { landmarks, type Block, type Landmark } from "./course.ts";
import { bottomRightControlsLeft, SCREEN_LAYOUT, screenScale } from "./layout.ts";
import { MOMENT_CHARS, createMomentsView } from "./moments-view.ts";
import type { MomentFrame, SfxStyle } from "./moments.ts";
import { GOAL_M, type SimState } from "./sim.ts";
import { SPEECH, SPEECH_CHARS, type BubbleStyle } from "./speech.ts";
import { createSpeechBubble } from "./speech-bubble.ts";
import { mixRgb, quadraticBezierPoint, stringLook, TiltGlow, type StringLook } from "./strings.ts";
import type { JointInputs, Seats, SeatState } from "./types.ts";

/** 色の決まりは docs/screens.md の「色・フォント・刷り」。部位ごとの色は shared/joints.ts */
const COLORS = {
  sky: 0xf6f1e7,
  text: 0x1f3a68,
  textSoft: 0x3f5275,
  outline: 0x1f3a68,
  goal: 0xa8282e,
  goalLabelBackground: 0xfbf8f0,
  /** ハードルの紅白と、階段の木の色 */
  hurdleRed: 0xa8282e,
  hurdleWhite: 0xfbf8f0,
  step: 0xd9c19a,
  stepEdge: 0xc2a682,
  torso: 0xc2a682,
  head: 0xf2cfae,
  foot: 0xf4efe3,
  face: 0x1f3a68,
  emptyLimb: 0xa2a7ad,
  seatOutline: 0x1f3a68,
  emptySeatOutline: 0x3f5275,
  seatPaper: 0xfbf8f0,
  seatText: 0x3f5275,
};

const SEAT_OFFSETS = [-238, -174, -10, 54];
const TAG_BOTTOM = 34;
const LABEL_LINE = 28;

// 左の脚を奥に、右の脚を手前に描く
const DRAW_ORDER: PartName[] = ["leftThigh", "leftShin", "torso", "rightThigh", "rightShin"];
const PART_ART_SLOTS: Record<PartName, Exclude<ArtSlot, "head">> = {
  torso: "torso",
  leftThigh: "thigh",
  rightThigh: "thigh",
  leftShin: "shin",
  rightShin: "shin",
};

const LAYOUT = {
  /** 画面の幅に入れたい長さ（m）。高さが足りないときは縮む */
  visibleWidthM: 9,
  /** 地面から画面の上までに入れたい高さ（m） */
  visibleHeightM: 3.6,
  /** 地面の目盛りに数字を出す範囲（m） */
  pegNumbers: { from: 2, to: 6 },
  /** 右上の道のり。値は 1280×720 でのもの（画面設計の S6）。fromRight は線の左端の、画面の右端からの距離 */
  route: { fromRight: 380, y: 80, length: 300 },
};

type FontState = "loaded" | "fallback";
const HUD_FONT_NAME: Record<FontState, string> = {
  loaded: "funyaoji-hud",
  fallback: "funyaoji-hud-fallback",
};
const installedHudFonts = new Set<FontState>();

function hudFontName(state: FontState): string {
  const name = HUD_FONT_NAME[state];
  if (installedHudFonts.has(state)) return name;
  // 以前の画面で代替フォントを計測していても、新しい字形の幅を使う
  if (state === "loaded") CanvasTextMetrics.clearMetrics();
  const { display } = canvasFonts();
  BitmapFont.install({
    name,
    chars: "0123456789.- m秒",
    resolution: Math.min(2, window.devicePixelRatio || 1),
    style: { fontFamily: display.family, fontSize: 64, fontWeight: display.weight, fill: 0xffffff },
  });
  installedHudFonts.add(state);
  return name;
}

// Canvas に本文フォントで描く字をすべて入れる。document.fonts.load は、渡した字を含む unicode-range のファイルしか読まない。
// ここに無い字は、代替フォントで描かれることがある
const BODY_CHARS = "0123456789 mQWOPスタートゴール左右ひざももあと秒OK!";

async function loadViewFonts(): Promise<boolean> {
  try {
    await fontsReady();
    const { display, body } = canvasFonts();
    const faces = await Promise.all([
      document.fonts.load(
        `${display.weight} 64px ${display.family}`,
        `0123456789.m秒${SPEECH_CHARS}${MOMENT_CHARS}`,
      ),
      document.fonts.load(`${body.weight} 24px ${body.family}`, BODY_CHARS),
      document.fonts.load(`${body.strongWeight} 24px ${body.family}`, BODY_CHARS),
    ]);
    return faces.every((face) => face.length > 0);
  } catch {
    return false;
  }
}

export interface View {
  /** 画面に合わせて、カメラと、距離・タイム・道のり・目盛りを出すかを変える */
  setScene(scene: Scene, nowMs?: number): void;
  /** 描画のたびに呼ばれる。dtSec は前のフレームからの実時間 */
  onFrame(callback: (dtSec: number) => void): void;
  setSeats(seats: Seats): void;
  setExpression(expression: Expression): void;
  /** おじさんの台詞を出す。undefined なら消す */
  say(text: string | undefined, nowMs?: number): void;
  readonly speech: string | undefined;
  /** ゴールテープを張り直し、紙吹雪・擬音・座り込みの予告を消す */
  resetMoments(): void;
  /** 出ている擬音の文字 */
  readonly sfx: string | undefined;
  /** コースの障害物（course.ts）を描き直す。障害物の無いモードは空を渡す */
  setCourse(course: readonly Block[]): void;
  /** moment は瞬間の演出の、このフレームの値（moments.ts） */
  render(state: SimState, inputs: JointInputs, dtSec: number, moment: MomentFrame): void;
  destroy(): void;
}

/** 部位の形を描く。m のまま描くと曲線が粗くなるので、cm で描いて 0.01 倍にする */
const CM = 100;
const IMAGE_GLOW_MARGIN_M = 0.05;

function drawShape(g: Graphics, shape: ShapeSpec): Graphics {
  if (shape.kind === "box") {
    return g.roundRect(
      (shape.ox - shape.hw) * CM,
      (shape.oy - shape.hh) * CM,
      shape.hw * 2 * CM,
      shape.hh * 2 * CM,
      Math.min(shape.hw, shape.hh) * 0.5 * CM,
    );
  }
  return g.circle(shape.ox * CM, shape.oy * CM, shape.r * CM);
}

function drawPart(g: Graphics, name: PartName, limbColor: ColorSource = COLORS.emptyLimb): void {
  g.clear();
  for (const shape of PART_SHAPES[name]) {
    if (shape.tag === "head") continue;
    const color = shape.tag === "foot" ? COLORS.foot : name === "torso" ? COLORS.torso : limbColor;
    drawShape(g, shape).fill(color).stroke({ width: 1.4, color: COLORS.outline });
  }
}

function drawHead(g: Graphics): void {
  for (const shape of PART_SHAPES.torso) {
    if (shape.tag === "head") {
      drawShape(g, shape).fill(COLORS.head).stroke({ width: 1.4, color: COLORS.outline });
    }
  }
  // 顔。進む向き（右）を向いている
  const headY = (TORSO_SIZE.hh + TORSO_SIZE.headR) * CM;
  g.circle(5, headY + 3, 1.6).fill(COLORS.face);
  g.moveTo(9, headY - 1)
    .lineTo(14, headY - 4)
    .lineTo(9, headY - 6)
    .stroke({ width: 1.4, color: COLORS.face });
}

function placeImage(sprite: Sprite, { image, texture }: LoadedImage, slot: ArtSlot): void {
  const t = imageTransform(image, texture, slot);
  sprite.anchor.set(t.anchorX, t.anchorY);
  sprite.position.set(t.x, t.y);
  sprite.scale.set(t.scaleX, t.scaleY);
  sprite.rotation = t.rotation;
}

function createPartNode(image: LoadedImage | undefined, slot: ArtSlot): Graphics | Sprite {
  if (image) {
    const sprite = new Sprite(image.texture);
    placeImage(sprite, image, slot);
    return sprite;
  }
  const graphics = new Graphics();
  graphics.scale.set(1 / CM);
  return graphics;
}

function paintPart(node: Graphics | Sprite, name: PartName, color = COLORS.emptyLimb): void {
  if (node instanceof Graphics) drawPart(node, name, color);
  else if (name !== "torso") node.tint = color;
}

function createPartGlow(
  part: PartName,
  image: LoadedImage | undefined,
  glowColor: number,
): Graphics | Sprite {
  if (image) {
    const slot = PART_ART_SLOTS[part];
    const sprite = new Sprite(image.texture);
    placeImage(sprite, image, slot);
    // 基準点が画像の中心からずれていても、両側へ同じだけ広げる
    const center = imagePointInPart(image.image, image.texture, slot, 0.5, 0.5);
    sprite.position.set(center.x, center.y);
    sprite.anchor.set(0.5);
    sprite.setSize(sprite.width + 2 * IMAGE_GLOW_MARGIN_M, sprite.height + 2 * IMAGE_GLOW_MARGIN_M);
    sprite.tint = glowColor;
    return sprite;
  }
  const graphics = new Graphics();
  graphics.scale.set(1 / CM);
  for (const shape of PART_SHAPES[part]) {
    if (shape.tag === "limb") drawShape(graphics, shape).stroke({ width: 12, color: glowColor });
  }
  return graphics;
}

/** 障害物を描く。部位と同じく cm で描いて 0.01 倍にする。座標は世界の m（上が +y） */
function drawCourse(g: Graphics, course: readonly Block[]): void {
  g.clear();
  const line = { width: 1.2, color: COLORS.outline };
  for (const b of course) {
    const x = b.x * CM;
    const w = b.width * CM;
    const h = b.height * CM;
    if (b.kind === "step") {
      // 上の面の縁を濃くして、段の切れ目を見せる
      g.rect(x, 0, w, h).fill(COLORS.step).stroke(line);
      g.rect(x, h - 1.5, w, 1.5).fill(COLORS.stepEdge);
      continue;
    }
    // 紅白に塗り分けた、低いハードル
    const bands = 3;
    for (let i = 0; i < bands; i++) {
      g.rect(x, (h * i) / bands, w, h / bands).fill(
        i % 2 === 0 ? COLORS.hurdleRed : COLORS.hurdleWhite,
      );
    }
    g.rect(x, 0, w, h).stroke(line);
  }
}

function label(text: string, size: number, color: ColorSource, bold = false): Text {
  const { body } = canvasFonts();
  return new Text({
    text,
    style: {
      fontFamily: body.family,
      fontSize: size,
      fontWeight: bold ? body.strongWeight : body.weight,
      fill: color,
    },
  });
}

function drawTag(tag: Graphics, color?: ColorSource): void {
  tag
    .clear()
    .roundRect(-20, -14, 40, 48, 10)
    .fill(color ?? COLORS.seatPaper);
  if (color !== undefined) {
    tag.stroke({ width: 2.5, color: COLORS.seatOutline });
    return;
  }

  // 画面内に見える輪郭を左から右へたどり、5px 描いて 4px 空ける
  const side = 28;
  const corner = (10 * Math.PI) / 2;
  const bottom = 20;
  const length = 2 * (side + corner) + bottom;
  const pointAt = (d: number): [number, number] => {
    if (d < side) return [-20, 24 - side + d];
    d -= side;
    if (d < corner) return [-10 - 10 * Math.cos(d / 10), 24 + 10 * Math.sin(d / 10)];
    d -= corner;
    if (d < bottom) return [-10 + d, TAG_BOTTOM];
    d -= bottom;
    if (d < corner) return [10 + 10 * Math.sin(d / 10), 24 + 10 * Math.cos(d / 10)];
    return [20, 24 - (d - corner)];
  };
  for (let start = 0; start < length; start += 9) {
    const end = Math.min(start + 5, length);
    tag.moveTo(...pointAt(start)).lineTo(...pointAt(end));
  }
  tag.stroke({ width: 2.5, color: COLORS.emptySeatOutline });
}

function drawString(
  line: Graphics,
  cx: number,
  x: number,
  y: number,
  color: number,
  glowColor: number,
  look: StringLook,
  glow: number,
): void {
  const control = {
    x: (cx + x) / 2 + look.slack * (x < cx ? 84 : -84),
    y: (TAG_BOTTOM + y) / 2 + look.slack * 68,
  };
  const stroke = (width: number, color: number, alpha: number) => {
    line.moveTo(cx, TAG_BOTTOM).quadraticCurveTo(control.x, control.y, x, y).stroke({
      width,
      color,
      alpha,
      cap: "round",
    });
  };
  const glowAlpha = 0.55 * glow;
  if (glow > 0) stroke(look.coreWidth + 10, glowColor, glowAlpha);
  stroke(look.outlineWidth, COLORS.seatOutline, look.alpha);
  stroke(look.coreWidth, mixRgb(color, COLORS.sky, look.skyBlend), look.alpha);

  const knot = quadraticBezierPoint({ x: cx, y: TAG_BOTTOM }, control, { x, y }, look.knotPosition);
  if (glow > 0) {
    line.circle(knot.x, knot.y, look.knotRadius + 6).fill({ color: glowColor, alpha: glowAlpha });
  }
  line
    .circle(knot.x, knot.y, look.knotRadius)
    .fill({ color, alpha: look.alpha })
    .stroke({ width: 2, color: COLORS.seatOutline, alpha: look.alpha });
}

/** options.onStep は、画像の読み込み、PixiJS の用意、フォントの読み込み（待つのは最大3秒）が終わるたびに呼ぶ */
export async function createView(
  container: HTMLElement,
  art: UncleArt = {},
  options: { bubbleStyle?: BubbleStyle; sfxStyle?: SfxStyle; onStep?: () => void } = {},
): Promise<View> {
  const { onStep } = options;
  const loaded = await loadUncleArt(art);
  onStep?.();
  const app = new Application();
  await app.init({
    resizeTo: container,
    background: COLORS.sky,
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  });
  onStep?.();
  // PixiJS の Text と BitmapFont は作った時点のフォントで字形を描き、あとでフォントが届いても描き直さない
  const fontsLoaded = loadViewFonts();
  let timeout = 0;
  const loadTimeout = new Promise<"timeout">((resolve) => {
    timeout = window.setTimeout(() => resolve("timeout"), 3000);
  });
  const fontState = await Promise.race([fontsLoaded, loadTimeout]);
  window.clearTimeout(timeout);
  onStep?.();
  const hudFont = hudFontName(fontState === true ? "loaded" : "fallback");
  app.canvas.style.display = "block";
  container.appendChild(app.canvas);
  // 要素の大きさだけが変わっても追従する（window の resize だけでは足りない）
  const observer = new ResizeObserver(() => app.queueResize());
  observer.observe(container);

  const backdrop = createBackdrop(app.renderer);
  // 重なりの順：ルーラー（地面と目盛り）→ おじさん → 糸と札 → 吹き出し → HUD
  const ruler = new Graphics();
  const labelLayer = new Container();
  const rulerLabels = new Map<string, Text>();
  const rulerLabel = (key: string, text: string, size: number, color: number, bold = false) => {
    let t = rulerLabels.get(key);
    if (!t) {
      t = label(text, size, color, bold);
      t.anchor.set(0.5, 0);
      labelLayer.addChild(t);
      rulerLabels.set(key, t);
    }
    return t;
  };

  // 「スタート」は、地面の上、スタートラインのすぐ左に置く。宙に置くと糸や結果の見出しに重なる
  const startLabel = new Container();
  function addStartLabel(): void {
    const text = label("スタート", 20, COLORS.text, true);
    text.anchor.set(1, 1);
    const paper = new Graphics()
      .roundRect(-text.width - 5, -text.height - 1, text.width + 10, text.height + 2, 4)
      .fill(BACKDROP_COLORS.face);
    startLabel.addChild(paper, text);
  }
  addStartLabel();

  // 世界の座標（m、上が +y）で動かす。原点の位置と拡大は、描くたびに決める
  const world = new Container();
  // 障害物は、おじさんの奥に描く
  const courseGraphics = new Graphics();
  courseGraphics.scale.set(1 / CM);
  world.addChild(courseGraphics);
  const parts = {} as Record<PartName, { node: Container; body: Graphics | Sprite }>;
  for (const name of DRAW_ORDER) {
    const node = new Container();
    const slot = PART_ART_SLOTS[name];
    const image = loaded[slot];
    const body = createPartNode(image, slot);
    paintPart(body, name);
    node.position.set(INITIAL_POSES[name].x, INITIAL_POSES[name].y);
    node.addChild(body);
    if (image?.lines) {
      const lines = new Sprite(image.lines);
      placeImage(lines, image, slot);
      node.addChild(lines);
    }
    parts[name] = { node, body };
    world.addChild(node);
  }
  const head = createPartNode(loaded.head?.normal, "head");
  if (head instanceof Graphics) {
    drawHead(head);
    parts.torso.node.addChild(head);
  } else {
    // 首の下を、胴の画像のシャツの襟で隠す
    parts.torso.node.addChildAt(head, 0);
  }
  function setExpression(expression: Expression): void {
    if (!(head instanceof Sprite) || !loaded.head) return;
    const image = loaded.head[expression];
    head.texture = image.texture;
    placeImage(head, image, "head");
  }

  const hud = new Container();
  const hudText = (text: string, size: number, color: number) =>
    new BitmapText({ text, style: { fontFamily: hudFont, fontSize: size, fill: color } });
  const distanceText = hudText("", 64, COLORS.text);
  const distanceUnit = hudText("m", 32, COLORS.text);
  // 小さい単位を、大きい数字の下端にそろえる
  distanceUnit.y = 28;
  const timeText = hudText("", 24, COLORS.textSoft);
  timeText.y = 76;
  hud.addChild(distanceText, distanceUnit, timeText);

  // 右上の、ゴールまでの道のり
  const { length: routeLength, y: routeY } = LAYOUT.route;
  const route = new Container();
  const routeBase = new Graphics()
    .moveTo(0, routeY)
    .lineTo(routeLength, routeY)
    .stroke({ width: 6, color: COLORS.text, alpha: 0.25, cap: "round" })
    .moveTo(routeLength, routeY + 2)
    .lineTo(routeLength, routeY - 30)
    .stroke({ width: 3, color: COLORS.text, cap: "round" })
    .poly([
      routeLength + 1,
      routeY - 30,
      routeLength + 24,
      routeY - 23,
      routeLength + 1,
      routeY - 16,
    ])
    .fill(COLORS.text);
  const routeProgress = new Graphics();
  const routeDot = new Graphics()
    .circle(0, 0, 11)
    .fill(COLORS.head)
    .stroke({ width: 3, color: COLORS.outline });
  routeDot.y = routeY;
  const routeLabels = new Container();
  const addRouteLabels = () => {
    for (const [text, x] of [
      ["0", 0],
      [`${GOAL_M}m`, routeLength],
    ] as const) {
      const t = label(text, 20, COLORS.text);
      t.anchor.set(0.5, 0);
      t.position.set(x, routeY + 14);
      routeLabels.addChild(t);
    }
  };
  addRouteLabels();
  route.addChild(routeBase, routeProgress, routeLabels, routeDot);

  const seatLayer = new Container();
  const strings = new Container();
  const markers = new Container();
  const tags = new Container();
  seatLayer.addChild(strings, markers, tags);
  const howtoLabels = createHowtoLabels(seatLayer, COLORS, (text, color) =>
    label(text, 20, color, true),
  );
  const tiltGlow = new TiltGlow();
  const seatCaption = (text: string) => {
    const caption = label(text, 20, COLORS.seatText, true);
    caption.anchor.set(0.5, 0);
    caption.visible = false;
    return caption;
  };
  const seatGraphics = SEATS.map((joint) => {
    const { color: hexColor, name } = JOINT_DISPLAY[joint];
    const color = Number.parseInt(hexColor.slice(1), 16);
    const glowColor = mixRgb(color, 0xffffff, 0.5);
    const physicsAnchor = STRING_ANCHORS[joint];
    const { part } = physicsAnchor;
    const image = loaded[PART_ART_SLOTS[part]];
    const stringAt = image?.image.stringAt ?? physicsAnchor;
    const partGlow = createPartGlow(part, image, glowColor);
    partGlow.visible = false;
    parts[part].node.addChildAt(partGlow, 0);
    const line = new Graphics();
    const marker = new Graphics()
      .circle(0, 0, 14)
      .fill(COLORS.seatOutline)
      .circle(0, 0, 12)
      .fill(color)
      .stroke({ width: 3, color: COLORS.seatPaper });
    marker.visible = false;
    const tag = new Graphics();
    drawTag(tag);
    const captions = new Container();
    const nameText = seatCaption(name);
    const detail = seatCaption("");
    const keyBox = new Graphics()
      .roundRect(-15, -2, 30, LABEL_LINE, 5)
      .fill(COLORS.seatPaper)
      .stroke({ width: 1, color: COLORS.emptySeatOutline });
    keyBox.visible = false;
    captions.addChild(nameText, keyBox, detail);
    strings.addChild(line);
    markers.addChild(marker);
    tags.addChild(tag, captions);
    const state = { kind: "empty" } as SeatState;
    return {
      line,
      marker,
      tag,
      captions,
      nameText,
      detail,
      keyBox,
      state,
      color,
      glowColor,
      partGlow,
      stringAt,
    };
  });

  const bubble = createSpeechBubble(options.bubbleStyle ?? SPEECH.defaultStyle);
  const moments = createMomentsView(app.renderer, options.sfxStyle);
  // 転倒・座り込みの横揺れで、背景からおじさんとテープまでをまとめて揺らす。札・HUD は揺らさない
  const scenery = new Container();
  scenery.addChild(
    backdrop.back,
    backdrop.ground,
    ruler,
    labelLayer,
    startLabel,
    world,
    moments.tape,
  );
  app.stage.addChild(
    scenery,
    seatLayer,
    moments.overlay,
    bubble.container,
    moments.confetti,
    hud,
    route,
  );

  let currentSeats: Seats | undefined;
  function setSeats(seats: Seats): void {
    currentSeats = seats;
    backdrop.setSeats(seats);
    SEATS.forEach((joint, i) => {
      const { state, showName, key } = seats[joint];
      const graphics = seatGraphics[i];
      const occupied = state.kind !== "empty";
      if (occupied !== (graphics.state.kind !== "empty")) {
        const color = occupied ? graphics.color : undefined;
        const { part } = STRING_ANCHORS[joint];
        paintPart(parts[part].body, part, color);
        drawTag(graphics.tag, color);
      }
      graphics.state = state;
      const idle = state.kind === "joined" && !state.active;
      graphics.tag.alpha = idle ? 0.4 : 1;
      graphics.line.alpha = state.kind === "reserved" ? 0.5 : graphics.tag.alpha;
      graphics.marker.alpha = graphics.line.alpha;
      graphics.marker.visible = occupied;

      const detail = state.kind === "reserved" ? `あと${state.remainingSec}秒` : (key ?? "");
      graphics.nameText.visible = showName;
      graphics.detail.visible = detail !== "";
      if (graphics.detail.text !== detail) graphics.detail.text = detail;
      // 隣の席のラベルを1行挟み、同じ席の2行目が重ならないようにする
      graphics.detail.y = showName ? 2 * LABEL_LINE : 0;
      graphics.keyBox.y = graphics.detail.y;
      graphics.keyBox.visible = key !== undefined;
    });
  }

  function rebuildTextsWithLoadedFont(): void {
    const loadedHudFont = hudFontName("loaded");
    distanceText.style.fontFamily = loadedHudFont;
    distanceUnit.style.fontFamily = loadedHudFont;
    timeText.style.fontFamily = loadedHudFont;
    for (const child of routeLabels.removeChildren()) child.destroy();
    addRouteLabels();
    for (const label of rulerLabels.values()) label.destroy();
    rulerLabels.clear();
    for (const child of startLabel.removeChildren()) child.destroy();
    addStartLabel();
    SEATS.forEach((joint, i) => {
      const graphics = seatGraphics[i];
      graphics.nameText.destroy();
      graphics.detail.destroy();
      graphics.nameText = seatCaption(JOINT_DISPLAY[joint].name);
      graphics.detail = seatCaption("");
      graphics.captions.addChildAt(graphics.nameText, 0);
      graphics.captions.addChild(graphics.detail);
    });
    if (currentSeats) setSeats(currentSeats);
    howtoLabels.rebuildTexts();
    moments.rebuildTexts();
  }
  if (fontState === "timeout") {
    void fontsLoaded.then((loaded) => {
      if (loaded && !seatLayer.destroyed) rebuildTextsWithLoadedFont();
    });
  }

  let courseMarks: Landmark[] = [];
  const camera = new Camera();
  let playing = false;
  function setScene(scene: Scene, nowMs = performance.now()): void {
    playing = scene === "playing";
    startLabel.visible = scene !== "result";
    hud.visible = playing;
    route.visible = playing;
    backdrop.setBuntingVisible(scene === "countdown" || scene === "playing");
    camera.setScene(scene, nowMs);
  }
  setScene("lobby");

  function render(state: SimState, inputs: JointInputs, dtSec: number, moment: MomentFrame): void {
    const { width: w, height: h } = app.screen;
    const ui = screenScale(w, h);
    const baseGroundY = h - SCREEN_LAYOUT.bandHeight * ui;
    const basePxPerM = Math.min(w / LAYOUT.visibleWidthM, baseGroundY / LAYOUT.visibleHeightM);
    // 一時的に描画領域が潰れたときは、目盛りの範囲を計算できない
    if (basePxPerM <= 0) return;
    const torso = state.poses.torso;
    const camX = camera.centerM(torso.x, w, basePxPerM, moment.nowMs);
    const baseOriginX = w * CAMERA.followX - camX * basePxPerM;
    // ゴールで寄るときは、胴の画面上の位置を動かさずに、地面ごと拡大する
    const pxPerM = basePxPerM * moment.zoom;
    const worldOriginX = baseOriginX + torso.x * (basePxPerM - pxPerM);
    const groundY = baseGroundY + torso.y * (pxPerM - basePxPerM);
    const screenX = (m: number) => worldOriginX + m * pxPerM;
    const frame = {
      width: w,
      height: h,
      ui,
      groundY,
      pxPerM,
      worldOriginX,
      nowMs: performance.now(),
      poses: state.poses,
      outcome: state.result?.outcome,
    };
    backdrop.update(frame);
    const shake = (moment.impact?.shakePx ?? 0) * ui;
    scenery.x = shake;

    world.position.set(worldOriginX, groundY);
    world.scale.set(pxPerM, -pxPerM);
    for (const name of PART_NAMES) {
      const pose = state.poses[name];
      parts[name].node.position.set(pose.x, pose.y);
      parts[name].node.rotation = pose.rot;
    }
    const headOffset = TORSO_SIZE.hh + TORSO_SIZE.headR;
    const headX = screenX(torso.x - headOffset * Math.sin(torso.rot)) + shake;
    const headY = groundY - (torso.y + headOffset * Math.cos(torso.rot)) * pxPerM;
    const headRadius = TORSO_SIZE.headR * pxPerM;
    moments.update(
      moment,
      frame,
      torso,
      // 擬音は胴の左上（吹き出しの反対側）に置く
      {
        x: screenX(torso.x - TORSO_SIZE.hw) + shake,
        y: groundY - (torso.y + TORSO_SIZE.hh) * pxPerM,
      },
      screenX(torso.x + TORSO_SIZE.hw),
      { x: headX, y: headY - headRadius },
      dtSec,
    );
    bubble.update({ headX, headY, headRadius, width: w, height: h, ui, nowMs: moment.nowMs });
    const tapeBehind = scenery.getChildIndex(moments.tape) < scenery.getChildIndex(world);
    if (tapeBehind !== moments.tapeCut) {
      scenery.setChildIndex(moments.tape, scenery.getChildIndex(world));
    }

    seatLayer.scale.set(ui);
    seatLayer.x = w / 2;
    SEATS.forEach((joint, i) => {
      const {
        state: seat,
        line,
        marker,
        tag,
        captions,
        color,
        glowColor,
        partGlow,
        stringAt,
      } = seatGraphics[i];
      const cx = SEAT_OFFSETS[i];
      tag.x = cx;
      captions.position.set(cx, TAG_BOTTOM + 6 + (i % 2) * LABEL_LINE);
      line.clear();

      const pose = state.poses[STRING_ANCHORS[joint].part];
      const input = seat.kind === "joined" ? inputs[joint] : undefined;
      const glow = tiltGlow.update(joint, input, dtSec);
      howtoLabels.update(
        joint,
        currentSeats?.[joint],
        {
          x: (screenX(pose.x) + shake - seatLayer.x) / ui,
          y: (groundY - pose.y * pxPerM) / ui,
        },
        glow,
        dtSec,
      );
      partGlow.visible = glow > 0;
      partGlow.alpha = glow * line.alpha;

      if (seat.kind === "empty") return;
      const cos = Math.cos(pose.rot);
      const sin = Math.sin(pose.rot);
      const wx = pose.x + stringAt.x * cos - stringAt.y * sin;
      const wy = pose.y + stringAt.x * sin + stringAt.y * cos;
      const x = (screenX(wx) + shake - seatLayer.x) / ui;
      const y = (groundY - wy * pxPerM) / ui;
      drawString(line, cx, x, y, color, glowColor, stringLook(input ?? 0), glow);
      marker.position.set(x, y);
    });
    howtoLabels.finishFrame();

    // 1m ごとの杭は backdrop が描く。数字はプレイ中だけ、紙色の下地を敷いて出す
    ruler.clear();
    for (const t of rulerLabels.values()) t.visible = false;
    const labelLimit = Math.min(w - SCREEN_LAYOUT.safeX * ui, bottomRightControlsLeft(w, ui));
    const { from, to } = LAYOUT.pegNumbers;
    for (let m = from; playing && m <= to; m++) {
      const x = screenX(m);
      const num = rulerLabel(`m${m}`, `${m}m`, 20, COLORS.text, true);
      num.scale.set(ui);
      num.position.set(x, groundY + 30 * ui);
      // 右下のボタンにかかる所と、安全領域の外には出さない
      num.visible =
        x - num.width / 2 >= SCREEN_LAYOUT.safeX * ui && x + num.width / 2 <= labelLimit;
      if (!num.visible) continue;
      ruler
        .roundRect(
          x - num.width / 2 - 5 * ui,
          num.y - ui,
          num.width + 10 * ui,
          num.height + 2 * ui,
          4 * ui,
        )
        .fill(BACKDROP_COLORS.face);
    }

    startLabel.scale.set(ui);
    startLabel.position.set(screenX(0) - 10 * ui, groundY - 6 * ui);

    // 障害物の名前を、障害物のすぐ上に出す（低くて見落としやすいので）
    for (const [i, mark] of courseMarks.entries()) {
      const t = rulerLabel(`course${i}`, mark.name, 20, COLORS.goal, true);
      t.visible = true;
      t.scale.set(ui);
      t.position.set(screenX(mark.x), groundY - (mark.height + 0.45) * pxPerM);
    }

    // ゴールしたら看板は消す。上に出る FINISH に重なり、ゴールの場所はテープと竿で分かるため
    if (!moment.goal) {
      const goalX = screenX(GOAL_M);
      const goalLabel = rulerLabel("goal", `ゴール ${GOAL_M}m`, 36, COLORS.text, true);
      goalLabel.visible = true;
      goalLabel.scale.set(ui);
      goalLabel.position.set(goalX, groundY - pxPerM * 2.6);
      const pad = 8 * ui;
      ruler
        .roundRect(
          goalX - goalLabel.width / 2 - pad,
          goalLabel.y - pad / 2,
          goalLabel.width + pad * 2,
          goalLabel.height + pad,
          8 * ui,
        )
        .fill(COLORS.goalLabelBackground)
        .stroke({ width: 3 * ui, color: COLORS.goal });
    }

    hud.scale.set(ui);
    hud.position.set(SCREEN_LAYOUT.safeX * ui, SCREEN_LAYOUT.safeY * ui);
    distanceText.text = formatDistance(state.distanceM);
    distanceUnit.x = distanceText.width + 4;
    timeText.text = `${formatTime(state.elapsedMs)}秒`;
    route.scale.set(ui);
    route.position.set(w - LAYOUT.route.fromRight * ui, 0);
    // 後ろに下がっても、点は 0 より左に行かない
    const progress = Math.min(1, Math.max(0, state.distanceM / GOAL_M));
    routeDot.x = progress * routeLength;
    routeProgress.clear();
    if (progress > 0) {
      routeProgress
        .moveTo(0, routeY)
        .lineTo(routeDot.x, routeY)
        .stroke({ width: 6, color: COLORS.text, cap: "round" });
    }
  }

  return {
    setScene,
    onFrame(callback) {
      app.ticker.add((ticker) => callback(ticker.deltaMS / 1000));
    },
    render,
    setSeats,
    setCourse(course) {
      courseMarks = landmarks(course);
      drawCourse(courseGraphics, course);
    },
    setExpression,
    say(text, nowMs = performance.now()) {
      bubble.say(text, nowMs);
    },
    resetMoments() {
      moments.reset();
    },
    get sfx() {
      return moments.sfx;
    },
    get speech() {
      return bubble.text;
    },
    destroy() {
      observer.disconnect();
      moments.destroy();
      bubble.destroy();
      backdrop.destroy();
      howtoLabels.destroy();
      app.destroy({ removeView: true }, { children: true });
    },
  };
}
