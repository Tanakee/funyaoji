// 紙に刷った運動会の校庭（背景と地面）を描く
import {
  CanvasSource,
  Container,
  FillPattern,
  Graphics,
  Rectangle,
  Sprite,
  Texture,
  TilingSprite,
  type Renderer,
} from "pixi.js";
import { PART_SHAPES, type PartName, type Pose } from "./body.ts";
import {
  bakeSceneryLayer,
  CROWD_PIECES,
  crowdPlacements,
  SCENERY_FONT_FAMILY,
  SCENERY_LAYERS,
  sceneryOffset,
  TENT_LABEL,
  type SceneryPiece,
} from "./scenery.ts";
import { loadSceneryArt, type CrowdArt } from "./scenery-load.ts";
import {
  CrowdReaction,
  crowdPose,
  flagAngle,
  FootfallDetector,
  footBottom,
  MOTION_LEVELS,
  parseBackdropMotion,
  Wind,
  type BackdropMotion,
  type CrowdState,
  type Footfall,
} from "./scenery-motion.ts";
import { GOAL_M } from "./sim.ts";
import type { GameResult, Seats } from "./types.ts";

export const BACKDROP_COLORS = {
  paper: 0xf3ead7,
  paperGrainA: 0xd9c9a6,
  paperGrainB: 0xe2d4b4,
  face: 0xfbf8f0,
  ink: 0x1f3a68,
  inkSoft: 0x3f5275,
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
  nowMs: number;
  /** おじさんの部位の位置（m、上が +y） */
  poses: Record<PartName, Pose>;
  outcome: GameResult["outcome"] | undefined;
};

export type Backdrop = {
  back: Container;
  ground: Container;
  /** おじさんの手前に描く砂ぼこり */
  front: Container;
  update(frame: BackdropFrame): void;
  setBuntingVisible(visible: boolean): void;
  setSeats(seats: Seats): void;
  destroy(): void;
};

declare global {
  interface Window {
    __funyaojiBackdrop?: {
      motion: BackdropMotion;
      crowd: CrowdState;
      flags: number;
      dust: number;
    };
  }
}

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
const FLAG_PAD = 2;
const FLAG_PATTERNS = 6;
const FLAGS_PER_TILE = 12;
const FLAG_HANGERS = Array.from({ length: FLAGS_PER_TILE }, (_, i) => {
  const x = 17 + 34 * i;
  const t = x / BUNTING_WIDTH;
  return { x, y: 4 + 120 * t * (1 - t) };
});
const CROWD_SKIP: ReadonlySet<SceneryPiece> = new Set(CROWD_PIECES);
const FOOT_SHAPE = PART_SHAPES.rightShin.find((s) => s.tag === "foot");
const SHINS = ["leftShin", "rightShin"] as const;

interface DustParticle {
  sprite: Sprite;
  age: number;
  xM: number;
  strength: number;
  vx: number;
  vy: number;
}
const LINE_LEAN = 0.3;
const GOAL_POST_M = 1.2;
const TRACK_FAR = 9;
const TRACK_NEAR = 106;
/** 地面の目盛りを描いておく範囲（m）。カメラがこの外に出ることはない */
export const MARKS_FROM_M = -30;
export const MARKS_TO_M = 80;

export function bakeTile(renderer: Renderer, target: Graphics, width: number, height: number) {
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

function drawBuntingRope(): Graphics {
  return new Graphics()
    .moveTo(0, 4)
    .quadraticCurveTo(BUNTING_WIDTH / 2, 64, BUNTING_WIDTH, 4)
    .stroke({ color: BACKDROP_COLORS.ink, width: 2, cap: "round" });
}

function dustTexture(): Texture {
  const size = 56;
  const resolution = 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * resolution;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(resolution, resolution);
    ctx.fillStyle = `#${BACKDROP_COLORS.soilGrain.toString(16).padStart(6, "0")}`;
    for (let y = 0; y < size; y += DOT_SIZE / 2) {
      for (let x = y % DOT_SIZE; x < size; x += DOT_SIZE) {
        const radius = 2.8 * (1 - Math.hypot(x - size / 2, y - size / 2) / (size / 2));
        if (radius <= 0) continue;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return new Texture({ source: new CanvasSource({ resource: canvas, resolution }) });
}

export function drawChalkMark(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const left = x - width / 2;
  const right = x + width / 2;
  const lean = height * LINE_LEAN;
  g.poly([left, y, right, y, right + lean, y + height, left + lean, y + height]).fill({
    color: BACKDROP_COLORS.face,
    alpha: 0.95,
  });
}

/** ゴールの2本の竿の上の端（奥・手前の順）。テープは moments-view.ts が、おじさんより手前に張る */
export function goalPostTops(goalX: number, groundY: number, ui: number, pxPerM: number) {
  const postHeight = GOAL_POST_M * pxPerM;
  const top = (offset: number) => ({
    x: goalX + offset * ui * LINE_LEAN,
    y: groundY + offset * ui - postHeight,
  });
  return [top(TRACK_FAR), top(TRACK_NEAR)] as const;
}

function drawGoal(g: Graphics, goalX: number, groundY: number, ui: number, pxPerM: number): void {
  const { ink, face } = BACKDROP_COLORS;
  const postHeight = GOAL_POST_M * pxPerM;
  const [{ x: farX, y: farTop }, { x: nearX, y: nearTop }] = goalPostTops(
    goalX,
    groundY,
    ui,
    pxPerM,
  );
  g.moveTo(farX, farTop + postHeight)
    .lineTo(farX, farTop)
    .moveTo(nearX, nearTop + postHeight)
    .lineTo(nearX, nearTop)
    .stroke({ color: ink, width: 6 * ui, cap: "round" });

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
  const buntingTexture = bakeTile(renderer, drawBuntingRope(), BUNTING_WIDTH, BUNTING_HEIGHT);
  const flagTextures = Array.from({ length: FLAG_PATTERNS }, (_, pattern) => {
    const flag = new Graphics();
    drawFlag(flag, FLAG_WIDTH / 2 + FLAG_PAD, FLAG_PAD, pattern, dots);
    return bakeTile(renderer, flag, FLAG_WIDTH + 2 * FLAG_PAD, FLAG_HEIGHT + 2 * FLAG_PAD);
  });
  const dustArt = dustTexture();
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
  const crowdLayer = new Container();
  const crowdSprites: { sprite: Sprite; art: CrowdArt[keyof CrowdArt]; group: number }[] = [];
  const scenery = SCENERY_LAYERS.map((spec) => {
    const sprite = new TilingSprite({ texture: Texture.EMPTY, visible: false, alpha: spec.alpha });
    back.addChild(sprite);
    if (spec.name === "mid") back.addChild(crowdLayer);
    return { spec, sprite };
  });
  const buntingLayer = new Container({ alpha: 0.75, visible: false });
  const bunting = new TilingSprite({ texture: buntingTexture });
  buntingLayer.addChild(bunting);
  back.addChild(buntingLayer);
  const flags: Sprite[] = [];

  let destroyed = false;
  let releaseCrowdArt: (() => void) | undefined;
  void loadSceneryArt().then(async ({ art, crowd, release, releaseCrowd }) => {
    try {
      // テントの画像が無いときは幕の字を Graphics と Text で描くので、フォントを待つ（最大3秒）
      if (!destroyed && art.tent === undefined) {
        await Promise.race([
          document.fonts.load(`900 24px ${SCENERY_FONT_FAMILY}`, TENT_LABEL).catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      if (destroyed) return;

      for (const { spec, sprite } of scenery) {
        const movingCrowd = spec.name === "mid" ? crowd : undefined;
        sprite.texture = bakeSceneryLayer(renderer, spec, art, dots, movingCrowd && CROWD_SKIP);
        sprite.visible = true;
        if (!movingCrowd) continue;
        releaseCrowdArt = releaseCrowd;
        crowdPlacements(spec).forEach(({ piece, x, flip }, group) => {
          const art = movingCrowd[piece];
          const texture = art.idle;
          for (let k = -1; k <= 2; k++) {
            const sprite = new Sprite({
              texture,
              anchor: { x: 0.5, y: texture.defaultAnchor?.y ?? 1 },
              x: x + texture.width / 2 + k * spec.width,
            });
            sprite.scale.x = flip ? -1 : 1;
            crowdLayer.addChild(sprite);
            crowdSprites.push({ sprite, art, group });
          }
        });
      }
      // 大きさを決め直す
      drawnKey = "";
    } finally {
      release();
      if (!releaseCrowdArt) releaseCrowd();
    }
  });

  const ground = new Container();
  const soilDots = new TilingSprite({ texture: soilTexture });
  // 横に続く線は画面に固定し、目盛りとゴールは世界の原点に合わせて横に動かす。
  // どちらも大きさが変わったときだけ描き直す
  const lines = new Graphics();
  const marks = new Graphics();
  const dustLayer = new Container();
  ground.addChild(soilDots, lines, marks);
  const dust: DustParticle[] = [];
  let nextDust = 0;
  let footfalls = SHINS.map(() => new FootfallDetector());

  const requestedMotion = parseBackdropMotion(window.location.search);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let motion: BackdropMotion = reducedMotion.matches ? "off" : requestedMotion;
  const updateMotion = () => {
    const next = reducedMotion.matches ? "off" : requestedMotion;
    if (motion === next) return;
    motion = next;
    footfalls = SHINS.map(() => new FootfallDetector());
    for (const { sprite } of dust) sprite.visible = false;
    nextDust = 0;
  };
  reducedMotion.addEventListener("change", updateMotion);

  const reaction = new CrowdReaction();
  const wind = new Wind();
  let lastMs: number | undefined;
  let windTime = 0;
  let lastOutcome: BackdropFrame["outcome"];

  function updateBunting(
    { width, height, ui, worldOriginX }: BackdropFrame,
    dtSec: number,
  ): number {
    if (!buntingLayer.visible) return 0;
    const origin = worldOriginX * BUNTING_PARALLAX;
    bunting.tilePosition.x = origin;
    if (motion !== "off") {
      windTime += dtSec;
      const rightmostX = width / ui + 2 * BUNTING_WIDTH;
      wind.advance(windTime, windTime - rightmostX / 900);
    }
    const tileWidth = BUNTING_WIDTH * ui;
    const firstTile = Math.floor(-origin / tileWidth) - 1;
    const lastTile = Math.ceil((width - origin) / tileWidth);
    let used = 0;
    let visible = 0;
    for (let tile = firstTile; tile <= lastTile; tile++) {
      for (let i = 0; i < FLAGS_PER_TILE; i++) {
        const { x, y } = FLAG_HANGERS[i];
        let sprite = flags[used];
        if (!sprite) {
          sprite = new Sprite({
            texture: flagTextures[i % FLAG_PATTERNS],
            anchor: { x: 0.5, y: FLAG_PAD / (FLAG_HEIGHT + 2 * FLAG_PAD) },
          });
          buntingLayer.addChild(sprite);
          flags.push(sprite);
        }
        used++;
        const sx = origin + tile * tileWidth + x * ui;
        sprite.visible = true;
        sprite.position.set(sx, bunting.y + y * ui);
        sprite.scale.set(ui);
        const angle =
          motion === "off"
            ? 0
            : flagAngle(
                windTime,
                sx / ui,
                tile * FLAGS_PER_TILE + i,
                MOTION_LEVELS[motion].wind,
                wind,
              );
        sprite.skew.x = angle;
        if (import.meta.env.DEV) {
          const half = (FLAG_WIDTH / 2 + 0.75) * ui;
          const drift = FLAG_HEIGHT * ui * Math.sin(angle);
          if (
            sx + half + Math.max(0, drift) > 0 &&
            sx - half + Math.min(0, drift) < width &&
            sprite.y < height
          )
            visible++;
        }
      }
    }
    for (let i = used; i < flags.length; i++) flags[i].visible = false;
    return visible;
  }

  function emitDust({ xM, strength }: Footfall): void {
    const { count, limit } = MOTION_LEVELS[motion].dust;
    for (let i = 0; i < count; i++) {
      let particle = dust[nextDust];
      if (!particle) {
        const sprite = new Sprite({ texture: dustArt, anchor: { x: 0.5, y: 0.8 } });
        dustLayer.addChild(sprite);
        particle = { sprite, age: 0, xM, strength, vx: 0, vy: 0 };
        dust.push(particle);
      }
      particle.sprite.visible = true;
      particle.age = 0;
      particle.xM = xM;
      particle.strength = strength;
      particle.vx = (i % 2 === 0 ? -1 : 1) * (55 + Math.random() * 40);
      particle.vy = -(15 + Math.random() * 15);
      // 寿命は全粒共通なので、上限まで使ったら最初に出した粒から使い直す
      nextDust = (nextDust + 1) % limit;
    }
  }

  function updateDust(frame: BackdropFrame, dtSec: number): number {
    if (motion === "off") return 0;
    const { poses, ui, groundY, worldOriginX, pxPerM } = frame;
    const { lifetime } = MOTION_LEVELS[motion].dust;
    for (const particle of dust) particle.age += dtSec;
    const foot = FOOT_SHAPE;
    if (foot?.kind === "box") {
      SHINS.forEach((shin, i) => {
        const { xM, yM } = footBottom(poses[shin], foot);
        const fall = footfalls[i].update(xM, yM, dtSec);
        if (fall) emitDust(fall);
      });
    }

    let visible = 0;
    for (const { sprite, age, xM, strength, vx, vy } of dust) {
      if (!sprite.visible) continue;
      const t = age / lifetime;
      if (t >= 1) {
        sprite.visible = false;
        continue;
      }
      const growth = 1 - (1 - t) ** 2;
      sprite.position.set(worldOriginX + xM * pxPerM + vx * age * ui, groundY + vy * age * ui);
      sprite.scale.set((0.45 + 0.7 * growth) * strength * ui);
      sprite.alpha = 0.85 * (1 - t);
      visible++;
    }
    return visible;
  }

  return {
    back,
    ground,
    front: dustLayer,
    update(frame) {
      const { width, height, ui, groundY, pxPerM, worldOriginX, nowMs, outcome } = frame;
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - (lastMs ?? nowMs)) / 1000));
      lastMs = nowMs;
      if (lastOutcome !== undefined && outcome === undefined) {
        footfalls = SHINS.map(() => new FootfallDetector());
      }
      lastOutcome = outcome;
      reaction.update(outcome, nowMs);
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
        crowdLayer.y = groundY;
        crowdLayer.scale.set(ui);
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

      for (const { spec, sprite } of scenery) {
        const offset = sceneryOffset(spec, width, ui, worldOriginX);
        sprite.tilePosition.x = offset;
        if (spec.name === "mid") {
          const tileWidth = spec.width * ui;
          crowdLayer.x = (((offset % tileWidth) + tileWidth) % tileWidth) - tileWidth;
        }
      }
      const crowd = reaction.sample(nowMs);
      const mood = crowd.state === "clap" ? "idle" : crowd.state;
      for (const { sprite, art, group } of crowdSprites) {
        const texture = art[mood];
        if (sprite.texture !== texture) {
          sprite.texture = texture;
          sprite.anchor.y = texture.defaultAnchor?.y ?? 1;
        }
        const { y, skew } = crowdPose(crowd, group, MOTION_LEVELS[motion].crowd);
        sprite.y = y;
        sprite.skew.x = skew;
      }
      const flags = updateBunting(frame, dtSec);
      const dust = updateDust(frame, dtSec);
      soilDots.tilePosition.x = worldOriginX;
      marks.x = worldOriginX;
      if (import.meta.env.DEV) {
        window.__funyaojiBackdrop = { motion, crowd: crowd.state, flags, dust };
      }
    },
    setBuntingVisible(visible) {
      // カウントダウンで立たせ直すときは、前の姿勢からの接地を拾わない
      if (visible) footfalls = SHINS.map(() => new FootfallDetector());
      buntingLayer.visible = visible;
    },
    setSeats(seats) {
      reaction.setSeats(seats, performance.now());
    },
    destroy() {
      destroyed = true;
      reducedMotion.removeEventListener("change", updateMotion);
      for (const { sprite } of scenery) {
        if (sprite.texture !== Texture.EMPTY) sprite.texture.destroy(true);
      }
      back.destroy({ children: true });
      ground.destroy({ children: true });
      dustLayer.destroy({ children: true });
      releaseCrowdArt?.();
      paperTexture.destroy(true);
      buntingTexture.destroy(true);
      for (const texture of flagTextures) texture.destroy(true);
      dustArt.destroy(true);
      soilTexture.destroy(true);
      dotTexture.destroy(true);
    },
  };
}
