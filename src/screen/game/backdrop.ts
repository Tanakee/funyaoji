// 紙に刷った運動会の校庭（背景と地面）を描く
import {
  CanvasSource,
  Container,
  FillPattern,
  Graphics,
  Rectangle,
  Texture,
  TilingSprite,
  type Renderer,
} from "pixi.js";
import {
  bakeSceneryLayer,
  SCENERY_FONT_FAMILY,
  SCENERY_LAYERS,
  sceneryOffset,
  TENT_LABEL,
} from "./scenery.ts";
import { loadSceneryArt } from "./scenery-load.ts";
import { GOAL_M } from "./sim.ts";

export const BACKDROP_COLORS = {
  paper: 0xf3ead7,
  paperGrainA: 0xd9c9a6,
  paperGrainB: 0xe2d4b4,
  face: 0xfbf8f0,
  ink: 0x1f3a68,
  beni: 0xa8282e,
  soil: 0xc99f6a,
  soilGrain: 0x8f6a3e,
  camel: 0xc2a682,
} as const;

export type BackdropFrame = {
  width: number;
  height: number;
  ui: number;
  groundY: number;
  pxPerM: number;
  /** 世界の x=0 m が画面のどこにあるか（px） */
  worldOriginX: number;
};

export type Backdrop = {
  back: Container;
  ground: Container;
  update(frame: BackdropFrame): void;
  setBuntingVisible(visible: boolean): void;
  destroy(): void;
};

const GRAIN_SIZE = 7;
/** 網点の間隔（px）。紙の目より少し粗くする */
const DOT_SIZE = 8;
const BUNTING_WIDTH = 400;
const BUNTING_HEIGHT = 60;
const BUNTING_PARALLAX = 0.35;
/** 左上のタイムの下に張る */
const BUNTING_Y = 172;
const FLAG_WIDTH = 26;
const FLAG_HEIGHT = 20;
const LINE_LEAN = 0.3;
const GOAL_POST_M = 1.2;
const TRACK_FAR = 9;
const TRACK_NEAR = 106;
/** 地面の目盛りを描いておく範囲（m）。カメラがこの外に出ることはない */
const MARKS_FROM_M = -30;
const MARKS_TO_M = 80;

function bakeTile(renderer: Renderer, target: Graphics, width: number, height: number) {
  const texture = renderer.generateTexture({
    target,
    frame: new Rectangle(0, 0, width, height),
    resolution: 3,
  });
  target.destroy();
  return texture;
}

/**
 * 網点の1目（藍の点を斜めの格子に置く）。FillPattern で塗りに敷く。
 * generateTexture で作ったテクスチャを FillPattern に渡すと点が平らな色に潰れたので、canvas で描く
 */
function dotTile(): Texture {
  const resolution = 2;
  const size = DOT_SIZE * resolution;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = `#${BACKDROP_COLORS.ink.toString(16).padStart(6, "0")}`;
    const dot = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.arc(x * size, y * size, r * size, 0, Math.PI * 2);
      ctx.fill();
    };
    dot(0.5, 0.5, 0.2);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      dot(x, y, 0.2);
    }
  }
  return new Texture({ source: new CanvasSource({ resource: canvas, resolution }) });
}

/** 旗の柄。刷りの3色（藍・土・らくだ色）と、藍の網点だけで描く。紅は使わない */
function drawFlag(g: Graphics, x: number, y: number, pattern: number, dots: FillPattern): void {
  const { face, ink, soil, camel } = BACKDROP_COLORS;
  const left = x - FLAG_WIDTH / 2;
  const right = x + FLAG_WIDTH / 2;
  const midY = y + FLAG_HEIGHT / 2;
  g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).fill(face);
  switch (pattern) {
    case 0:
      // 藍の地に白の丸
      g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).fill(ink);
      g.circle(x, midY, 5.5).fill(face);
      break;
    case 1:
      // 土とらくだ色の縦の二色
      g.rect(left, y, FLAG_WIDTH / 2, FLAG_HEIGHT).fill(soil);
      g.rect(x, y, FLAG_WIDTH / 2, FLAG_HEIGHT).fill(camel);
      break;
    case 2:
      // 白の地に藍の網点の丸
      g.circle(x, midY, 6.5).fill({ fill: dots, alpha: 1 });
      g.circle(x, midY, 6.5).stroke({ color: ink, width: 1.5 });
      break;
    case 3:
      // らくだ色の地に藍の横帯
      g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).fill(camel);
      g.rect(left, midY - 3, FLAG_WIDTH, 6).fill(ink);
      break;
    case 4:
      // 藍の網点の地に土の十字
      g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).fill({ fill: dots, alpha: 1 });
      g.rect(x - 2.5, y, 5, FLAG_HEIGHT).fill(soil);
      g.rect(left, midY - 2.5, FLAG_WIDTH, 5).fill(soil);
      break;
    case 5:
      // 土の地に白の斜めの帯
      g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).fill(soil);
      g.poly([left, y + FLAG_HEIGHT, left + 8, y + FLAG_HEIGHT, right, y + 6, right, y]).fill(face);
      break;
  }
  g.rect(left, y, FLAG_WIDTH, FLAG_HEIGHT).stroke({ color: ink, width: 1.5 });
}

function drawBunting(dots: FillPattern): Graphics {
  const g = new Graphics();
  g.moveTo(0, 4)
    .quadraticCurveTo(BUNTING_WIDTH / 2, 64, BUNTING_WIDTH, 4)
    .stroke({ color: BACKDROP_COLORS.ink, width: 2, cap: "round" });
  for (let i = 0; i < 12; i++) {
    const x = 17 + 34 * i;
    const t = x / BUNTING_WIDTH;
    const y = 4 + 120 * t * (1 - t);
    drawFlag(g, x, y, i % 6, dots);
    // 右端をまたぐ旗は、次のタイルの左端で続く。
    if (x + FLAG_WIDTH / 2 > BUNTING_WIDTH) drawFlag(g, x - BUNTING_WIDTH, y, i % 6, dots);
  }
  return g;
}

function drawChalkMark(g: Graphics, x: number, y: number, width: number, height: number): void {
  const left = x - width / 2;
  const right = x + width / 2;
  const lean = height * LINE_LEAN;
  g.poly([left, y, right, y, right + lean, y + height, left + lean, y + height]).fill({
    color: BACKDROP_COLORS.face,
    alpha: 0.95,
  });
}

function drawGoal(g: Graphics, goalX: number, groundY: number, ui: number, pxPerM: number): void {
  const { ink, beni, face } = BACKDROP_COLORS;
  const farY = groundY + TRACK_FAR * ui;
  const nearY = groundY + TRACK_NEAR * ui;
  const farX = goalX + TRACK_FAR * ui * LINE_LEAN;
  const nearX = goalX + TRACK_NEAR * ui * LINE_LEAN;
  const postHeight = GOAL_POST_M * pxPerM;
  const farTop = farY - postHeight;
  const nearTop = nearY - postHeight;
  g.moveTo(farX, farY)
    .lineTo(farX, farTop)
    .moveTo(nearX, nearY)
    .lineTo(nearX, nearTop)
    .stroke({ color: ink, width: 6 * ui, cap: "round" });

  const midX = (farX + nearX) / 2;
  const midY = (farTop + nearTop) / 2 + 8 * ui;
  g.moveTo(farX, farTop)
    .quadraticCurveTo(midX, midY, nearX, nearTop)
    .stroke({ color: ink, width: 13 * ui, cap: "round" });
  g.moveTo(farX, farTop)
    .quadraticCurveTo(midX, midY, nearX, nearTop)
    .stroke({ color: beni, width: 8 * ui, cap: "round" });

  g.rect(farX, farTop, 43 * ui, 15 * ui)
    .fill(ink)
    .stroke({ color: ink, width: 2 * ui });
  g.rect(farX, farTop + 15 * ui, 43 * ui, 15 * ui)
    .fill(face)
    .stroke({ color: ink, width: 2 * ui });
  g.circle(farX, farTop, 5 * ui)
    .fill(face)
    .stroke({ color: ink, width: 2 * ui });
}

export function createBackdrop(renderer: Renderer): Backdrop {
  const { paper, paperGrainA, paperGrainB, soil, soilGrain, face, ink } = BACKDROP_COLORS;
  // 地の色ごとタイルに焼き、画面いっぱいを塗るのを1回で済ませる
  const paperTexture = bakeTile(
    renderer,
    new Graphics()
      .rect(0, 0, GRAIN_SIZE, GRAIN_SIZE)
      .fill(paper)
      .circle(1.5, 2, 0.8)
      .fill({ color: paperGrainA, alpha: 0.7 })
      .circle(5, 5.5, 0.6)
      .fill({ color: paperGrainB, alpha: 0.7 }),
    GRAIN_SIZE,
    GRAIN_SIZE,
  );
  // 網点の1目。焼くときの塗りにだけ使い、画面には直に出さない
  const dotTexture = dotTile();
  const dots = new FillPattern({ texture: dotTexture, repetition: "repeat" });
  const buntingTexture = bakeTile(renderer, drawBunting(dots), BUNTING_WIDTH, BUNTING_HEIGHT);
  const soilTexture = bakeTile(
    renderer,
    new Graphics()
      .rect(0, 0, GRAIN_SIZE, GRAIN_SIZE)
      .fill(soil)
      .circle(3.5, 3.5, 1.2)
      .fill({ color: soilGrain, alpha: 0.28 }),
    GRAIN_SIZE,
    GRAIN_SIZE,
  );

  let drawnKey = "";
  const back = new Container();
  const paperDots = new TilingSprite({ texture: paperTexture });
  back.addChild(paperDots);
  // 遠景は、遠い順に重ねる。部品の画像が届いてから1回だけ焼き、それまでは出さない
  const scenery = SCENERY_LAYERS.map((spec) => {
    const sprite = new TilingSprite({ texture: Texture.EMPTY, visible: false, alpha: spec.alpha });
    back.addChild(sprite);
    return { spec, sprite };
  });
  const bunting = new TilingSprite({ texture: buntingTexture, alpha: 0.75 });
  back.addChild(bunting);

  let destroyed = false;
  void loadSceneryArt().then(async ({ art, release }) => {
    // テントの画像が無いときは幕の字を Graphics と Text で描くので、フォントを待つ（最大3秒）
    if (art.tent === undefined) {
      await Promise.race([
        document.fonts.load(`900 24px ${SCENERY_FONT_FAMILY}`, TENT_LABEL).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
    if (destroyed) {
      release();
      return;
    }
    for (const layer of scenery) {
      layer.sprite.texture = bakeSceneryLayer(renderer, layer.spec, art, dots);
      layer.sprite.visible = true;
    }
    release();
    // 大きさを決め直す
    drawnKey = "";
  });

  const ground = new Container();
  const soilDots = new TilingSprite({ texture: soilTexture });
  // 横に続く線は画面に固定し、目盛りとゴールは世界の原点に合わせて横に動かす。
  // どちらも大きさが変わったときだけ描き直す
  const lines = new Graphics();
  const marks = new Graphics();
  ground.addChild(soilDots, lines, marks);

  return {
    back,
    ground,
    update({ width, height, ui, groundY, pxPerM, worldOriginX }) {
      const key = `${width}|${height}|${ui}|${groundY}|${pxPerM}`;
      if (key !== drawnKey) {
        drawnKey = key;
        paperDots.setSize(width, height);
        paperDots.tileScale.set(ui);
        for (const { sprite } of scenery) {
          sprite.setSize(width, sprite.texture.height * ui);
          sprite.tileScale.set(ui);
          sprite.y = groundY - sprite.texture.height * ui;
        }
        bunting.y = BUNTING_Y * ui;
        bunting.setSize(width, buntingTexture.height * ui);
        bunting.tileScale.set(ui);

        const groundHeight = height - groundY;
        soilDots.y = groundY;
        soilDots.setSize(width, groundHeight);
        soilDots.tileScale.set(ui);

        const edgeY = groundY + 1.5 * ui;
        const farY = groundY + TRACK_FAR * ui;
        const nearY = groundY + TRACK_NEAR * ui;
        lines.clear();
        lines
          .moveTo(0, edgeY)
          .lineTo(width, edgeY)
          .stroke({ color: ink, width: 3 * ui });
        lines
          .moveTo(0, farY)
          .lineTo(width, farY)
          .moveTo(0, nearY)
          .lineTo(width, nearY)
          .stroke({ color: face, alpha: 0.95, width: 5 * ui });

        marks.clear();
        const goalX = GOAL_M * pxPerM;
        drawChalkMark(marks, 0, groundY, 12 * ui, groundHeight);
        drawChalkMark(marks, goalX, groundY, 24 * ui, groundHeight);
        for (let m = MARKS_FROM_M; m <= MARKS_TO_M; m++) {
          drawChalkMark(marks, m * pxPerM, groundY, 8 * ui, (m % 5 === 0 ? 26 : 16) * ui);
        }
        drawGoal(marks, goalX, groundY, ui, pxPerM);
      }

      // 毎フレームは、層の位置だけを動かす
      for (const { spec, sprite } of scenery) {
        sprite.tilePosition.x = sceneryOffset(spec, width, ui, worldOriginX);
      }
      // tilePosition は tileScale に関係なく、画面上の px でずらせる。
      bunting.tilePosition.x = worldOriginX * BUNTING_PARALLAX;
      soilDots.tilePosition.x = worldOriginX;
      marks.x = worldOriginX;
    },
    setBuntingVisible(visible) {
      bunting.visible = visible;
    },
    destroy() {
      destroyed = true;
      for (const { sprite } of scenery) {
        if (sprite.texture !== Texture.EMPTY) sprite.texture.destroy(true);
      }
      back.destroy({ children: true });
      ground.destroy({ children: true });
      paperTexture.destroy(true);
      buntingTexture.destroy(true);
      soilTexture.destroy(true);
      dotTexture.destroy(true);
    },
  };
}
