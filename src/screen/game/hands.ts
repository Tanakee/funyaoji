// 操り人形師の手の絵。絵の部品と、糸を付ける点の座標は、ここだけで読む。描く側（puppeteer.ts）は HandArt だけを見る
import {
  Assets,
  Container,
  Graphics,
  Rectangle,
  Spritesheet,
  type PointData,
  type Renderer,
  type SpritesheetData,
  type Texture,
} from "pixi.js";
import atlasData from "./hand-art/hands.json";

/**
 * 手のアトラス（左手の「ふだん」と「引いた」、白の布）。座標は hands.json に、手首（布を巻く所の中央）・
 * 手首の幅・糸を付ける指先を、切り抜く前の絵の px で書く。undefined にすると、Graphics で描いた仮の手になる
 */
const HAND_ATLAS: { image: string; data: SpritesheetData } | undefined = {
  image: new URL("./hand-art/hands.webp", import.meta.url).href,
  data: atlasData as SpritesheetData,
};
/** アトラスの手を、手首の幅が 1280×720 でこの px になるように縮める */
const WRIST_WIDTH = 27;
/** 布の幅は、手首の幅のこの倍 */
const BAND_OVER_WRIST = 1.3;
/** 袖（アトラスの絵の腕の上の端を隠す）の倍率 */
const SLEEVE_SCALE = 0.72;

const INK = 0x1f3a68;
const PAPER = 0xfbf8f0;
const SKIN = 0xf2cfae;
const SHADE = 0xd9a07a;
const OUTLINE = { color: INK, width: 2.5, join: "round" } as const;

/** 絵1枚の置き方。origin（絵の px）を手首に合わせ、scale 倍して描く */
export interface PlacedImage {
  texture: Texture;
  origin: PointData;
  /** 絵の px を、1280×720 での px に直す倍率 */
  scale: number;
}

/** 手の絵1枚。左手で描く。右手は表示の側で左右を反転する */
export interface HandFrame extends PlacedImage {
  /** 糸を付ける指先（絵の px） */
  fingertip: PointData;
}

export interface HandArt {
  idle: HandFrame;
  pull: HandFrame;
  /** 白の布。表示の側で tint を掛けて、その人の色にする */
  band: PlacedImage;
  /** 手の絵の上に重ねる袖。仮の手は袖ごと描いてあるので無い */
  sleeve?: PlacedImage;
  /** 布の上の端（手首から上へ、1280×720 での px）。名前の札をこれより上に置く */
  bandTop: number;
  destroy(): void;
}

type AtlasFrame = {
  wrist?: PointData;
  wristWidth?: number;
  fingertip?: PointData;
  center?: PointData;
  width?: number;
};

function readAtlas(sheet: Spritesheet, renderer: Renderer): HandArt | undefined {
  const frames = sheet.data.frames as Record<string, AtlasFrame | undefined>;
  const idleFrame = frames.idle;
  const wristWidth = idleFrame?.wristWidth;
  if (!wristWidth) return undefined;
  const scale = WRIST_WIDTH / wristWidth;
  const handFrame = (name: "idle" | "pull"): HandFrame | undefined => {
    const texture = sheet.textures[name];
    const { wrist, fingertip } = frames[name] ?? {};
    return texture && wrist && fingertip ? { texture, origin: wrist, fingertip, scale } : undefined;
  };
  const idle = handFrame("idle");
  const pull = handFrame("pull");
  const bandTexture = sheet.textures.band;
  const { center, width } = frames.band ?? {};
  if (!idle || !pull || !bandTexture || !center || !width) return undefined;
  const bandScale = (WRIST_WIDTH * BAND_OVER_WRIST) / width;
  const sleeveGraphics = drawSleeve();
  const sleeveTexture = renderer.generateTexture({
    target: sleeveGraphics,
    frame: new Rectangle(-30, -160, 60, 160),
    antialias: true,
  });
  sleeveGraphics.destroy();
  return {
    idle,
    pull,
    band: { texture: bandTexture, origin: center, scale: bandScale },
    sleeve: { texture: sleeveTexture, origin: { x: 30, y: 160 + 4 }, scale: SLEEVE_SCALE },
    bandTop: (bandTexture.frame.height / 2) * bandScale,
    // アトラスは Assets が持つので、ここで作った袖だけを片付ける
    destroy() {
      sleeveTexture.destroy(true);
    },
  };
}

function drawSleeve(): Graphics {
  return new Graphics()
    .moveTo(-23, -156)
    .lineTo(22, -156)
    .quadraticCurveTo(26, -53, 18, -8)
    .quadraticCurveTo(0, -2, -18, -8)
    .quadraticCurveTo(-25, -50, -23, -156)
    .closePath()
    .fill(PAPER)
    .stroke(OUTLINE)
    .moveTo(-11, -43)
    .quadraticCurveTo(-13, -29, -8, -17)
    .stroke({ color: INK, width: 1.2, alpha: 0.45, cap: "round" });
}

function drawIdleHand(g: Graphics): void {
  g.moveTo(-15, -15)
    .quadraticCurveTo(-13, 5, -20, 17)
    .quadraticCurveTo(-23, 26, -22, 36)
    .quadraticCurveTo(-21, 44, -16, 41)
    .lineTo(-14, 31)
    .lineTo(-13, 44)
    .quadraticCurveTo(-12, 52, -7, 48)
    .lineTo(-4, 32)
    .lineTo(-3, 47)
    .quadraticCurveTo(-2, 56, 3, 51)
    .lineTo(6, 33)
    .lineTo(8, 50)
    .quadraticCurveTo(10, 60, 15, 53)
    .quadraticCurveTo(18, 45, 17, 28)
    .quadraticCurveTo(20, 18, 25, 22)
    .quadraticCurveTo(30, 27, 34, 23)
    .quadraticCurveTo(36, 18, 28, 11)
    .quadraticCurveTo(21, 5, 16, 8)
    .quadraticCurveTo(12, -1, 15, -15)
    .closePath()
    .fill(SKIN)
    .stroke(OUTLINE)
    .moveTo(-17, 25)
    .quadraticCurveTo(-2, 29, 13, 24)
    .quadraticCurveTo(5, 32, -12, 32)
    .closePath()
    .fill(SHADE)
    .moveTo(12, 12)
    .quadraticCurveTo(8, 15, 8, 21)
    .stroke({ color: INK, width: 1.2, cap: "round" });
}

/** 指を握って糸をつまみ、手首を外へ返した手。手首を原点に、返す前の向きで描く */
function drawPulledHand(): Graphics {
  return new Graphics()
    .moveTo(-15, -15)
    .quadraticCurveTo(-14, 5, -19, 20)
    .quadraticCurveTo(-22, 32, -14, 36)
    .quadraticCurveTo(-11, 41, -5, 38)
    .quadraticCurveTo(-1, 43, 4, 39)
    .quadraticCurveTo(10, 43, 13, 36)
    .quadraticCurveTo(18, 30, 17, 22)
    .quadraticCurveTo(24, 20, 24, 13)
    .quadraticCurveTo(22, 4, 15, 6)
    .quadraticCurveTo(12, -3, 15, -15)
    .closePath()
    .fill(SKIN)
    .stroke(OUTLINE)
    .moveTo(-17, 18)
    .quadraticCurveTo(-2, 24, 14, 19)
    .quadraticCurveTo(5, 28, -14, 27)
    .closePath()
    .fill(SHADE)
    .moveTo(-9, 31)
    .lineTo(-9, 36)
    .moveTo(-1, 32)
    .lineTo(-1, 38)
    .moveTo(7, 32)
    .lineTo(7, 37)
    .moveTo(15, 9)
    .quadraticCurveTo(10, 16, 4, 22)
    .stroke({ color: INK, width: 1.2, cap: "round" });
}

/** 引いた絵で、手首を外へ返す角度（rad）。右手は絵ごと反転するので、どちらも外へ返る */
const PULL_ROTATION = 0.5;
/** 握った指で糸をつまむ所（返す前、手首から） */
const PULL_PINCH = { x: 10, y: 40 };

/** 仮の布。白で描き、tint で色を掛ける。縁の藍は tint で少し色が乗るが、暗いまま残る */
function drawBand(): Graphics {
  const g = new Graphics();
  const finish = () => g.fill(0xffffff).stroke({ color: INK, width: 2, join: "round" });
  // 結びの端は帯の下に垂らす
  g.poly([22, 6, 30, 6, 38, 24, 31, 22, 27, 26]).closePath();
  finish();
  g.poly([23, 6, 30, 8, 25, 27, 21, 24, 17, 26]).closePath();
  finish();
  g.roundRect(-35, -9, 70, 18, 5);
  finish();
  return g;
}

function makePlaceholder(renderer: Renderer): HandArt {
  const textures: Texture[] = [];
  const bake = (target: Container, frame: Rectangle) => {
    const texture = renderer.generateTexture({ target, frame, antialias: true });
    textures.push(texture);
    target.destroy({ children: true });
    return texture;
  };
  // 仮の手は、1280×720 での px の 1.2 倍の大きさで描いてある
  const scale = 1.2;
  const handBounds = new Rectangle(-40, -160, 80, 224);
  const wrist = { x: 40, y: 160 };
  const idle = drawSleeve();
  drawIdleHand(idle);
  const pull = new Container();
  const pulledHand = drawPulledHand();
  pulledHand.rotation = PULL_ROTATION;
  pull.addChild(drawSleeve(), pulledHand);
  const cos = Math.cos(PULL_ROTATION);
  const sin = Math.sin(PULL_ROTATION);
  const pinch = {
    x: wrist.x + PULL_PINCH.x * cos - PULL_PINCH.y * sin,
    y: wrist.y + PULL_PINCH.x * sin + PULL_PINCH.y * cos,
  };
  const bandBounds = new Rectangle(-40, -12, 80, 40);
  const center = { x: 40, y: 12 };
  return {
    idle: { texture: bake(idle, handBounds), origin: wrist, fingertip: { x: 52, y: 216 }, scale },
    pull: { texture: bake(pull, handBounds), origin: wrist, fingertip: pinch, scale },
    band: { texture: bake(drawBand(), bandBounds), origin: center, scale },
    bandTop: 9 * scale,
    destroy() {
      for (const texture of textures) texture.destroy(true);
    },
  };
}

export async function loadHandArt(renderer: Renderer): Promise<HandArt> {
  if (HAND_ATLAS !== undefined) {
    try {
      const texture = await Assets.load<Texture>(HAND_ATLAS.image);
      const sheet = new Spritesheet(texture, HAND_ATLAS.data);
      await sheet.parse();
      const art = readAtlas(sheet, renderer);
      if (art) return art;
    } catch (error) {
      console.warn("手の絵を読み込めませんでした。仮の手で描きます", error);
    }
  }
  return makePlaceholder(renderer);
}
