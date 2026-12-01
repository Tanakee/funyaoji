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
import { loadUncleArt, type LoadedArt, type LoadedImage } from "./art-load.ts";
import {
  imagePointInPart,
  imageTransform,
  type ArtSlot,
  type Expression,
  type UncleArt,
} from "./art.ts";
import { BACKDROP_COLORS, BUNTING_ABOVE_GROUND } from "./backdrop.ts";
import { createBallView } from "./ball-view.ts";
import {
  INITIAL_POSES,
  PART_NAMES,
  PART_SHAPES,
  STRING_ANCHORS,
  TORSO_SIZE,
  type PartName,
  type Pose,
  type ShapeSpec,
} from "./body.ts";
import { formatDistance, formatTime } from "./format.ts";
import { createHowtoLabels } from "./howto-labels.ts";
import { Camera, frameLayout, type Framing, type Scene } from "./camera.ts";
import type { Block } from "./course.ts";
import { createCourseView } from "./course-view.ts";
import { parseFootShadow } from "./foot-shadow.ts";
import { createFootShadows } from "./foot-shadow-view.ts";
import type { Stage } from "./stage.ts";
import { createStageBackdrop } from "./stage-backdrop.ts";
import { createStationCourseView } from "./station-course-view.ts";
import { STATION_NOTICE } from "./station-motion.ts";
import { bottomRightControlsLeft, parseResultLayout, SCREEN_LAYOUT } from "./layout.ts";
import { MOMENT_CHARS, createMomentsView } from "./moments-view.ts";
import type { MomentFrame, SfxStyle } from "./moments.ts";
import { createPuppeteer } from "./puppeteer.ts";
import { GOAL_M, type SimState } from "./sim.ts";
import { SPEECH, SPEECH_CHARS, type BubbleStyle } from "./speech.ts";
import { createSpeechBubble } from "./speech-bubble.ts";
import { mixRgb, TiltGlow, type StringStyle } from "./strings.ts";
import { SUPPORT, type SupportState } from "./support.ts";
import { createSupportString } from "./support-view.ts";
import { createSweat } from "./sweat-view.ts";
import type { JointInputs, Seats } from "./types.ts";

/** 色の決まりは docs/screens.md の「色・フォント・刷り」。部位ごとの色は shared/joints.ts */
const COLORS = {
  sky: 0xf6f1e7,
  text: 0x1f3a68,
  textSoft: 0x3f5275,
  outline: 0x1f3a68,
  goal: 0xa8282e,
  goalLabelBackground: 0xfbf8f0,
  torso: 0xc2a682,
  head: 0xf2cfae,
  foot: 0xf4efe3,
  face: 0x1f3a68,
  emptyLimb: 0xa2a7ad,
  seatOutline: 0x1f3a68,
  seatPaper: 0xfbf8f0,
};

/** AI の影の印（画面の端の札と道のりの点）の色。影の絵の藍の一色刷りとそろえる */
const GHOST_COLORS = { fill: 0xa9b6cf, outline: 0x4a5f86 };

/** AI の影の、このフレームの姿勢（game.ts が記録の列から引く） */
export interface GhostFrame {
  poses: Record<PartName, Pose>;
  distanceM: number;
}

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
  /** 地面の目盛りに数字を出す範囲（m） */
  pegNumbers: { from: 2, to: 6 },
  /** 右上の道のり。値は 1280×720 でのもの（画面設計の S6）。fromRight は線の左端の、画面の右端からの距離 */
  route: { fromRight: 380, y: 80, length: 300 },
  /**
   * 切り取り方を変えた画面（ひとりで遊ぶページの縦向き）での、駅の放送の札の上の端（ui が 1 のときの px）。
   * 上の手が出ている間は指先の下に、手を引っ込めたら（ゴールと結果）画面の上に出す
   */
  framedNoticeY: { belowHands: 172, top: 18 },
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
const BODY_CHARS = `0123456789 mQWOPAIスタートゴール左右ひざももあと秒OK!ハードル階段カラン！${SUPPORT.cut.text}`;

const STATION_BODY_CHARS = `段差${Object.values(STATION_NOTICE).join("")}`;

async function loadViewFonts(): Promise<boolean> {
  try {
    await fontsReady();
    const { display, body } = canvasFonts();
    const faces = await Promise.all([
      document.fonts.load(
        `${display.weight} 64px ${display.family}`,
        `0123456789.m秒${SPEECH_CHARS}${MOMENT_CHARS}`,
      ),
      document.fonts.load(`${body.weight} 24px ${body.family}`, BODY_CHARS + STATION_BODY_CHARS),
      document.fonts.load(
        `${body.strongWeight} 24px ${body.family}`,
        BODY_CHARS + STATION_BODY_CHARS,
      ),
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
  setSupport(state: SupportState): void;
  readonly support: SupportState;
  setSweating(on: boolean): void;
  /** おじさんの台詞を出す。undefined なら消す */
  say(text: string | undefined, nowMs?: number): void;
  readonly speech: string | undefined;
  /** ゴールテープを張り直し、紙吹雪・擬音・座り込みの予告を消す */
  resetMoments(): void;
  /** 出ている擬音の文字 */
  readonly sfx: string | undefined;
  /** コースの障害物（course.ts）を描き直す。障害物の無いモードは空を渡す */
  setCourse(course: readonly Block[]): void;
  setStage(stage: Stage): void;
  /** moment は瞬間の演出の、このフレームの値（moments.ts）。ghost は AI の影と走るときだけ渡す */
  render(
    state: SimState,
    inputs: JointInputs,
    dtSec: number,
    moment: MomentFrame,
    ghost?: GhostFrame,
  ): void;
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

/** options.onStep は、画像の読み込み、PixiJS の用意、フォントの読み込み（待つのは最大3秒）が終わるたびに呼ぶ */
export async function createView(
  container: HTMLElement,
  art: UncleArt = {},
  options: {
    bubbleStyle?: BubbleStyle;
    stringStyle?: StringStyle;
    sfxStyle?: SfxStyle;
    hideHud?: () => boolean;
    framing?: () => Framing | undefined;
    /** AI の影の部位の画像。渡したときだけ読み込み、影を描く */
    ghostArt?: UncleArt;
    onStep?: () => void;
  } = {},
): Promise<View> {
  const { onStep, hideHud, framing } = options;
  // 影の絵は待たずに始める（影を切っている人を、影の絵の読み込みで待たせない）。読めたら影を組み立てる
  const ghostArtLoading = options.ghostArt && loadUncleArt(options.ghostArt);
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
  const puppeteer = await createPuppeteer(app.renderer, label, options.stringStyle);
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

  const backdrop = createStageBackdrop(app.renderer, label);
  let stage: Stage = "schoolyard";
  // setStage と setCourse はどちらが先に来てもよいように、最後のコースを覚えて、ステージが変わったら描き直す
  let courseBlocks: readonly Block[] = [];
  // 重なりの順：ルーラー → 後ろの糸 → コース → 足元の影 → ハードル → おじさん → 支え糸 → 汗 → 砂ぼこり → 前の糸 → 手 → 部位の名前 → 吹き出し → HUD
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
  const course = createCourseView(label);
  const footShadows = createFootShadows(parseFootShadow(location.search));
  world.addChild(course.art, footShadows.graphics, course.hurdles);
  // AI の影は、自分のおじさんの奥に描く。左右の脚の重なりは、自分のおじさんと同じ
  const ghostLayer = new Container();
  ghostLayer.visible = false;
  const ghostParts = {} as Record<PartName, Container>;
  let ghostReady = false;
  function buildGhost(ghostLoaded: LoadedArt): void {
    if (ghostLayer.destroyed) return;
    for (const name of DRAW_ORDER) {
      const node = new Container();
      const body = createPartNode(ghostLoaded[PART_ART_SLOTS[name]], PART_ART_SLOTS[name]);
      if (body instanceof Graphics) drawPart(body, name, GHOST_COLORS.fill);
      node.addChild(body);
      ghostParts[name] = node;
      ghostLayer.addChild(node);
    }
    const ghostHead = createPartNode(ghostLoaded.head?.normal, "head");
    if (ghostHead instanceof Graphics) {
      drawHead(ghostHead);
      ghostParts.torso.addChild(ghostHead);
    } else ghostParts.torso.addChildAt(ghostHead, 0);
    ghostReady = true;
  }
  if (ghostArtLoading) {
    world.addChild(ghostLayer);
    void ghostArtLoading.then(buildGhost);
  }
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
  // 野次の玉は、おじさんの手前に描く
  const balls = createBallView();
  world.addChild(balls.layer);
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
  // 道のりの AI の印。自分の点の奥に、小さく出す
  const routeGhost = new Container();
  routeGhost.visible = false;
  routeGhost.y = routeY;
  const routeGhostLabel = new Container();
  const addRouteGhostLabel = () => {
    const t = label("AI", 16, GHOST_COLORS.outline, true);
    t.anchor.set(0.5, 1);
    t.y = -10;
    routeGhostLabel.addChild(t);
  };
  addRouteGhostLabel();
  routeGhost.addChild(
    new Graphics()
      .circle(0, 0, 8)
      .fill(GHOST_COLORS.fill)
      .stroke({ width: 2.5, color: GHOST_COLORS.outline }),
    routeGhostLabel,
  );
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
  route.addChild(routeBase, routeProgress, routeLabels, routeGhost, routeDot);

  // 影が画面の外に出たときに、影のいる向きの端に出す札
  const ghostMarker = new Container();
  ghostMarker.visible = false;
  const ghostMarkerTag = new Graphics();
  const ghostMarkerArrow = new Graphics();
  const ghostMarkerText = new Container();
  const addGhostMarkerText = () => {
    const t = label("AI", 22, COLORS.text, true);
    t.anchor.set(0.5);
    ghostMarkerText.addChild(t);
    const w = t.width + 18;
    const h = t.height + 6;
    ghostMarkerTag
      .clear()
      .roundRect(-w / 2, -h / 2, w, h, 6)
      .fill(GHOST_COLORS.fill)
      .stroke({ width: 2.5, color: GHOST_COLORS.outline });
    // 右向きの三角。左の端では左右を返す
    ghostMarkerArrow
      .clear()
      .poly([w / 2 + 4, -9, w / 2 + 17, 0, w / 2 + 4, 9])
      .fill(GHOST_COLORS.outline);
  };
  addGhostMarkerText();
  ghostMarker.addChild(ghostMarkerTag, ghostMarkerText, ghostMarkerArrow);

  const seatLayer = new Container();
  const howtoLabels = createHowtoLabels(seatLayer, COLORS, (text, color) =>
    label(text, 20, color, true),
  );
  const tiltGlow = new TiltGlow();
  const keyboardGlow = new TiltGlow();
  const seatGraphics = SEATS.map((joint) => {
    const { color: hexColor } = JOINT_DISPLAY[joint];
    const color = Number.parseInt(hexColor.slice(1), 16);
    const glowColor = mixRgb(color, 0xffffff, 0.5);
    const physicsAnchor = STRING_ANCHORS[joint];
    const { part } = physicsAnchor;
    const image = loaded[PART_ART_SLOTS[part]];
    const stringAt = image?.image.stringAt ?? physicsAnchor;
    const partGlow = createPartGlow(part, image, glowColor);
    partGlow.visible = false;
    parts[part].node.addChildAt(partGlow, 0);
    return { color, partGlow, stringAt };
  });

  const bubble = createSpeechBubble(options.bubbleStyle ?? SPEECH.defaultStyle);
  const moments = createMomentsView(app.renderer, options.sfxStyle);
  const support = createSupportString(label);
  const sweat = createSweat();
  let sweating = false;
  // 転倒・座り込みの横揺れで、背景からおじさん・砂ぼこり・テープまでをまとめて揺らす。手・札・HUD は揺らさない。
  // 後ろの糸と支え糸は重なりの都合で scenery に入れるが、上の端は揺れを打ち消して手と同じ画面の座標に置く（render）
  const scenery = new Container();
  scenery.addChild(
    backdrop.back,
    backdrop.ground,
    ruler,
    labelLayer,
    course.signs,
    startLabel,
    puppeteer.back,
    world,
    support.container,
    sweat.container,
    backdrop.front,
    moments.tape,
    // ハードルが倒れた擬音は、脚に隠れないよう、おじさんより手前に出す
    course.pops,
  );
  app.stage.addChild(
    scenery,
    puppeteer.front,
    puppeteer.hands,
    seatLayer,
    moments.overlay,
    bubble.container,
    ghostMarker,
    moments.confetti,
    backdrop.noticeLayer,
    hud,
    route,
  );

  let currentSeats: Seats | undefined;
  function setSeats(seats: Seats): void {
    SEATS.forEach((joint, i) => {
      const occupied = seats[joint].state.kind !== "empty";
      const wasOccupied = (currentSeats?.[joint].state.kind ?? "empty") !== "empty";
      if (occupied === wasOccupied) return;
      const { part } = STRING_ANCHORS[joint];
      paintPart(parts[part].body, part, occupied ? seatGraphics[i].color : undefined);
    });
    currentSeats = seats;
    backdrop.setSeats(seats);
    puppeteer.setSeats(seats);
  }

  const stationCourse = createStationCourseView(label);
  function placeCourse(): void {
    course.setCourse(stage === "station" ? [] : courseBlocks);
    stationCourse.setCourse(stage === "station" ? courseBlocks : []);
  }
  world.addChildAt(stationCourse.art, world.getChildIndex(course.art));
  scenery.addChildAt(stationCourse.signs, scenery.getChildIndex(course.signs));

  function rebuildTextsWithLoadedFont(): void {
    const loadedHudFont = hudFontName("loaded");
    distanceText.style.fontFamily = loadedHudFont;
    distanceUnit.style.fontFamily = loadedHudFont;
    timeText.style.fontFamily = loadedHudFont;
    for (const child of routeLabels.removeChildren()) child.destroy();
    addRouteLabels();
    for (const child of routeGhostLabel.removeChildren()) child.destroy();
    addRouteGhostLabel();
    for (const child of ghostMarkerText.removeChildren()) child.destroy();
    addGhostMarkerText();
    for (const label of rulerLabels.values()) label.destroy();
    rulerLabels.clear();
    puppeteer.rebuildTexts();
    support.rebuildTexts();
    for (const child of startLabel.removeChildren()) child.destroy();
    addStartLabel();
    howtoLabels.rebuildTexts();
    moments.rebuildTexts();
    course.rebuildTexts();
    stationCourse.rebuildTexts();
    backdrop.rebuildTexts();
  }
  if (fontState === "timeout") {
    void fontsLoaded.then((loaded) => {
      if (loaded && !seatLayer.destroyed) rebuildTextsWithLoadedFont();
    });
  }

  const camera = new Camera();
  let playing = false;
  let resultScene = false;
  const resultLayout = parseResultLayout(location.search);
  function setScene(scene: Scene, nowMs = performance.now()): void {
    playing = scene === "playing";
    resultScene = scene === "result";
    startLabel.visible = !resultScene;
    hud.visible = playing;
    route.visible = playing;
    backdrop.setBuntingVisible(scene === "countdown" || scene === "playing");
    camera.setScene(scene, nowMs);
  }
  setScene("lobby");

  function render(
    state: SimState,
    inputs: JointInputs,
    dtSec: number,
    moment: MomentFrame,
    ghost?: GhostFrame,
  ): void {
    const { width: w, height: h } = app.screen;
    const shot = framing?.();
    const {
      ui,
      sceneryUi,
      groundY: baseGroundY,
      pxPerM: basePxPerM,
      followX,
    } = frameLayout(w, h, shot);
    // 一時的に描画領域が潰れたときは、目盛りの範囲を計算できない
    if (basePxPerM <= 0) return;
    const torso = state.poses.torso;
    const camX = camera.centerM(torso.x, w, basePxPerM, moment.nowMs, followX);
    const baseOriginX = w * followX - camX * basePxPerM;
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
    const handsRetracted = moment.goal || resultScene;
    const { belowHands, top } = LAYOUT.framedNoticeY;
    backdrop.update(
      shot
        ? {
            ...frame,
            sceneryUi,
            buntingY: groundY - BUNTING_ABOVE_GROUND * sceneryUi,
            noticeY: (handsRetracted ? top : belowHands) * ui,
          }
        : frame,
    );
    if (stage === "station") {
      // 「段差」「階段」の札は、駅の白線と同じに、縦長の画面では寄せた大きさで出す
      stationCourse.layout({ screenX, groundY, ui: sceneryUi });
      // B の横長の賞状と記録の札を避ける
      backdrop.noticeLayer.y = resultScene && resultLayout === "b" ? 200 * ui : 0;
    }
    const shake = (moment.impact?.shakePx ?? 0) * ui;
    scenery.x = shake;

    world.position.set(worldOriginX, groundY);
    world.scale.set(pxPerM, -pxPerM);
    footShadows.update(state.poses, courseBlocks, state.hurdles);
    for (const name of PART_NAMES) {
      const pose = state.poses[name];
      parts[name].node.position.set(pose.x, pose.y);
      parts[name].node.rotation = pose.rot;
    }
    // 結果の画面では、止まった自分のおじさんだけを見せる
    const showGhost = ghost !== undefined && ghostReady && !resultScene;
    ghostLayer.visible = showGhost;
    routeGhost.visible = showGhost;
    ghostMarker.visible = false;
    if (showGhost) {
      for (const name of PART_NAMES) {
        const pose = ghost.poses[name];
        ghostParts[name].position.set(pose.x, pose.y);
        ghostParts[name].rotation = pose.rot;
      }
      const ghostTorso = ghost.poses.torso;
      const ghostX = screenX(ghostTorso.x) + shake;
      if (ghostX < 0 || ghostX > w) {
        const markerUi = shot ? sceneryUi : ui;
        const right = ghostX > w;
        ghostMarker.visible = true;
        ghostMarker.scale.set(markerUi);
        ghostMarkerArrow.scale.x = right ? 1 : -1;
        const halfWidth = (ghostMarkerTag.width / 2 + 20) * markerUi;
        const margin = SCREEN_LAYOUT.safeX * ui * 0.5;
        // 高さは影の胴の高さ。上から下りる手と、地面の目盛りの数字にかからない所に収める
        const torsoY = groundY - ghostTorso.y * pxPerM;
        ghostMarker.position.set(
          right ? w - margin - halfWidth : margin + halfWidth,
          Math.min(groundY - 40 * markerUi, Math.max(h * 0.4, torsoY)),
        );
      }
    }
    const headOffset = TORSO_SIZE.hh + TORSO_SIZE.headR;
    const cos = Math.cos(torso.rot);
    const sin = Math.sin(torso.rot);
    const headX = screenX(torso.x - headOffset * sin);
    const headY = groundY - (torso.y + headOffset * cos) * pxPerM;
    const headRadius = TORSO_SIZE.headR * pxPerM;
    const anchor = SUPPORT.shoulder;
    support.update({
      shoulder: {
        x: screenX(torso.x + anchor.x * cos - anchor.y * sin),
        y: groundY - (torso.y + anchor.x * sin + anchor.y * cos) * pxPerM,
      },
      topX: w / 2 + SUPPORT.topOffsetX * ui - shake,
      height: h,
      ui,
      dtSec,
    });
    sweat.update({
      head: { x: headX, y: headY, r: headRadius },
      ui,
      dtSec,
      active: sweating && !state.result && !resultScene,
    });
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
      { x: headX + shake, y: headY - headRadius },
      dtSec,
    );
    bubble.update({
      headX: headX + shake,
      headY,
      headRadius,
      width: w,
      height: h,
      ui,
      nowMs: moment.nowMs,
    });
    const tapeBehind = scenery.getChildIndex(moments.tape) < scenery.getChildIndex(world);
    if (tapeBehind !== moments.tapeCut) {
      scenery.setChildIndex(moments.tape, scenery.getChildIndex(world));
    }

    seatLayer.scale.set(ui);
    seatLayer.x = w / 2;
    puppeteer.layout(seatLayer.x, ui);
    // 糸の両端は画面の座標（手は揺れず、糸の先は揺れた脚に付く）。scenery の揺れの分を戻す
    puppeteer.back.x -= shake;
    puppeteer.setRetracted(handsRetracted);
    SEATS.forEach((joint, i) => {
      const { partGlow, stringAt } = seatGraphics[i];
      const seat = currentSeats?.[joint];
      const pose = state.poses[STRING_ANCHORS[joint].part];
      const joined = seat?.state.kind === "joined" ? seat.state : undefined;
      const input = joined ? inputs[joint] : undefined;
      const keyboardInput = !joined && seat?.key !== undefined ? inputs[joint] : undefined;
      const glow = tiltGlow.update(joint, input, dtSec);
      const debugGlow = keyboardGlow.update(joint, keyboardInput, dtSec);
      howtoLabels.update(
        joint,
        seat,
        {
          x: (screenX(pose.x) + shake - seatLayer.x) / ui,
          y: (groundY - pose.y * pxPerM) / ui,
        },
        glow,
        dtSec,
      );
      partGlow.visible = glow > 0;
      partGlow.alpha = glow * (joined?.active ? 1 : 0.4);

      const cos = Math.cos(pose.rot);
      const sin = Math.sin(pose.rot);
      const wx = pose.x + stringAt.x * cos - stringAt.y * sin;
      const wy = pose.y + stringAt.x * sin + stringAt.y * cos;
      const x = (screenX(wx) + shake - seatLayer.x) / ui;
      const y = (groundY - wy * pxPerM) / ui;
      puppeteer.update(
        joint,
        { x, y },
        input ?? keyboardInput ?? 0,
        joined ? glow : debugGlow,
        dtSec,
      );
    });
    howtoLabels.finishFrame();

    // 1m ごとの杭は backdrop が描く。数字はプレイ中だけ、紙色の下地を敷いて出す
    ruler.clear();
    for (const t of rulerLabels.values()) t.visible = false;
    // 切り取り方を変えた画面（ひとりで遊ぶページの縦向き）は、右下のボタンを Canvas の外に置く
    const labelLimit = Math.min(
      w - SCREEN_LAYOUT.safeX * ui,
      shot ? Infinity : bottomRightControlsLeft(w, ui),
    );
    const { from, to } = LAYOUT.pegNumbers;
    // 切り取り方を変えた画面（ひとりで遊ぶページの縦向き）は、Canvas を縮めて出すので、目盛りの数字を背景と同じだけ大きくする
    const labelUi = shot ? sceneryUi : ui;
    for (let m = from; playing && m <= to; m++) {
      const x = screenX(m);
      const num = rulerLabel(`m${m}`, `${m}m`, 20, COLORS.text, true);
      num.scale.set(labelUi);
      num.position.set(x, groundY + 30 * labelUi);
      // 右下のボタンにかかる所と、安全領域の外には出さない
      num.visible =
        x - num.width / 2 >= SCREEN_LAYOUT.safeX * ui && x + num.width / 2 <= labelLimit;
      if (!num.visible) continue;
      ruler
        .roundRect(
          x - num.width / 2 - 5 * labelUi,
          num.y - labelUi,
          num.width + 10 * labelUi,
          num.height + 2 * labelUi,
          4 * labelUi,
        )
        .fill(BACKDROP_COLORS.face);
    }

    startLabel.scale.set(ui);
    startLabel.position.set(screenX(0) - 10 * ui, groundY - 6 * ui);

    course.setHurdles(state.hurdles);
    balls.update(state.balls);
    course.layout({ screenX, groundY, ui });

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

    hud.alpha = route.alpha = hideHud?.() ? 0 : 1;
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
    if (ghost) {
      const ghostProgress = Math.min(1, Math.max(0, ghost.distanceM / GOAL_M));
      routeGhost.x = ghostProgress * routeLength;
      // ゴールの旗に近づいたら、「AI」の字を点の左に寄せて、旗に重ねない
      routeGhostLabel.x = (-Math.max(0, ghostProgress - 0.85) / 0.15) * 16;
    }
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
    setStage(next) {
      stage = next;
      backdrop.setStage(next);
      moments.tape.visible = next !== "station";
      placeCourse();
    },
    setCourse(blocks) {
      courseBlocks = blocks;
      placeCourse();
    },
    setExpression,
    setSupport(state) {
      support.setState(state);
    },
    get support() {
      return support.state;
    },
    setSweating(on) {
      sweating = on;
    },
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
      puppeteer.destroy();
      support.destroy();
      sweat.destroy();
      app.destroy({ removeView: true }, { children: true });
    },
  };
}
