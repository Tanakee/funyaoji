// 駅の背景。遠景と中景は焼いて繰り返し、改札と電車は世界の座標に置く
import {
  Container,
  Graphics,
  Rectangle,
  RenderLayer,
  Sprite,
  TilingSprite,
  type Renderer,
} from "pixi.js";
import {
  BACKDROP_COLORS,
  MARKS_FROM_M,
  MARKS_TO_M,
  bakeTile,
  drawChalkMark,
  type Backdrop,
  type BackdropFrame,
} from "./backdrop.ts";
import { COURSE_ART } from "./course-view.ts";
import { GOAL_M } from "./sim.ts";
import { loadStationArt, type StationArt } from "./station-load.ts";
import { stationMotion } from "./station-motion.ts";
import { createStationNotice, type StationLabel } from "./station-notice.ts";

const { paper, paperGrainA, camel, face, ink } = BACKDROP_COLORS;
const TRAIN_DOOR_CENTER_M = 9.85;
const DOOR_OPENING = { left: 383, right: 492 };
/** 戸の絵の上下の端（アトラスの train の座標）。閉まった戸で、扉の枠と敷居まで覆い、中のおじさんの足も隠す */
const DOOR_LEAF = { top: 203, bottom: 423 };
const TRAIN_DOOR_CENTER_PX = (DOOR_OPENING.left + DOOR_OPENING.right) / 2;
const TRAIN_PX_PER_M = (DOOR_OPENING.right - DOOR_OPENING.left) / 1.3;
const TRAIN_SILL_Y = 418;
const TRAIN_LEFT_M = TRAIN_DOOR_CENTER_M - TRAIN_DOOR_CENTER_PX / TRAIN_PX_PER_M;
const GATE_PX_PER_M = 160;
const WHITE_LINE_Y = 78;
/**
 * 縦長の画面（sceneryUi を渡されたとき）だけ、ホームが広く見えるので、白線の手前に点字ブロックを敷く。
 * 値は ui が 1 のときの px。top はブロックの上の端の、地面の線からの深さ。白線の上の「段差」「階段」の札より下に置く
 */
const TACTILE = { top: 104, size: 30, dots: 5, dotRadius: 2.4, lineGap: 7, lineWidth: 4 };

/** 点字ブロック1枚。継ぎ目と点の列は、段差の札や縁石と同じ傾きで、手前に来るほど右にずらす */
function tactileTile(): Graphics {
  const { size, dots, dotRadius } = TACTILE;
  const { lean } = COURSE_ART;
  const tile = new Graphics().rect(0, 0, size, size).fill(camel);
  const pitch = size / dots;
  // 右の端からはみ出す分は、左の端に回して隣の1枚と繋げる
  for (let row = 0; row < dots; row++) {
    const y = pitch * (row + 0.5);
    for (let col = 0; col < dots; col++) {
      const x = pitch * (col + 0.5) + y * lean;
      tile.circle(x, y, dotRadius).circle(x - size, y, dotRadius);
    }
  }
  tile.fill({ color: face, alpha: 0.85 });
  for (const x of [0, size]) tile.moveTo(x, 0).lineTo(x + size * lean, size);
  return tile.stroke({ color: paper, width: 1.5 });
}

function addPiece(
  root: Container,
  texture: StationArt[keyof StationArt],
  x: number,
  y: number,
  scale: number,
): void {
  if (!texture) return;
  const piece = new Sprite({ texture, x, y });
  piece.scale.set(scale);
  root.addChild(piece);
}

declare global {
  interface Window {
    __funyaojiStation?: Pick<ReturnType<typeof stationMotion>, "door" | "trainX" | "notice">;
  }
}

function createStationTrain(front: RenderLayer) {
  const node = new Container();
  const doors = new Container({ visible: false });
  const y = DOOR_LEAF.top - TRAIN_SILL_Y;
  const leftDoor = new Sprite({ y });
  const rightDoor = new Sprite({ y });
  const opening = new Graphics()
    .rect(
      DOOR_OPENING.left - TRAIN_DOOR_CENTER_PX,
      DOOR_LEAF.top - TRAIN_SILL_Y,
      DOOR_OPENING.right - DOOR_OPENING.left,
      DOOR_LEAF.bottom - DOOR_LEAF.top,
    )
    .fill(0xffffff);
  doors.addChild(opening, leftDoor, rightDoor);
  doors.mask = opening;
  node.addChild(doors);
  let hasTrainArt = false;

  return {
    node,
    update(close: number, goal: boolean, trainX: number, frame: BackdropFrame) {
      // 描画順だけを変え、開口のマスクも戸と一緒に動かす
      if (goal) front.attach(doors);
      else front.detach(doors);
      node.x = trainX * TRAIN_PX_PER_M;
      node.visible =
        hasTrainArt && frame.worldOriginX + (TRAIN_LEFT_M + trainX) * frame.pxPerM <= frame.width;
      doors.visible = close > 0;
      leftDoor.x = DOOR_OPENING.left - TRAIN_DOOR_CENTER_PX - leftDoor.width * (1 - close);
      rightDoor.x = DOOR_OPENING.right - TRAIN_DOOR_CENTER_PX - rightDoor.width * close;
    },
    setArt({ train, doorLeafLeft, doorLeafRight }: StationArt) {
      if (!train) return;
      const body = new Sprite({ texture: train, x: -TRAIN_DOOR_CENTER_PX });
      body.anchor.set(0, TRAIN_SILL_Y / train.height);
      node.addChildAt(body, 0);
      hasTrainArt = true;
      if (doorLeafLeft) leftDoor.texture = doorLeafLeft;
      if (doorLeafRight) rightDoor.texture = doorLeafRight;
    },
    destroy() {
      front.detach(doors);
    },
  };
}

function bakeStationLayer(renderer: Renderer, root: Container, width: number, height: number) {
  const texture = renderer.generateTexture({
    target: root,
    frame: new Rectangle(0, 0, width, height),
    resolution: 2,
    antialias: true,
  });
  root.destroy({ children: true });
  return texture;
}

function createRoofTile(renderer: Renderer, art: StationArt) {
  if (!art.roof) return undefined;
  const root = new Container();
  const height = 300;
  const width = 522;
  const scale = width / art.roof.width;
  addPiece(root, art.roof, 0, height, scale);
  addPiece(root, art.roof, width, height, scale);
  if (art.sign) addPiece(root, art.sign, 42, 66, 200 / art.sign.width);
  if (art.clock) addPiece(root, art.clock, width + 96, 66, 60 / art.clock.height);
  return bakeStationLayer(renderer, root, width * 2, height);
}

function createCommuterTile(renderer: Renderer, art: StationArt) {
  if (!art.commutersA && !art.commutersB) return undefined;
  const root = new Container();
  const height = 110;
  if (art.commutersA) addPiece(root, art.commutersA, 26, height, height / art.commutersA.height);
  if (art.commutersB) addPiece(root, art.commutersB, 421, height, height / art.commutersB.height);
  return bakeStationLayer(renderer, root, 780, height);
}

export function createStationBackdrop(
  renderer: Renderer,
  label: StationLabel,
): Backdrop & {
  notice: ReturnType<typeof createStationNotice>;
} {
  const back = new Container();
  const ground = new Container();
  const front = new RenderLayer();
  const train = createStationTrain(front);
  const notice = createStationNotice(label);
  // 配置の更新と発車時の移動を別の Container に持たせる
  const trainPlacement = new Container();
  trainPlacement.addChild(train.node);
  const skyTexture = bakeTile(
    renderer,
    new Graphics().rect(0, 0, 8, 8).fill(paper).circle(2, 3, 0.7).fill(paperGrainA),
    8,
    8,
  );
  const platformTexture = bakeTile(
    renderer,
    new Graphics().rect(0, 0, 8, 8).fill(paper).circle(2, 2, 0.9).circle(6, 6, 0.9).fill(camel),
    8,
    8,
  );
  const sky = new TilingSprite({ texture: skyTexture });
  const roof = new TilingSprite({ alpha: 0.65, visible: false });
  const commuters = new TilingSprite({ alpha: 0.68, visible: false });
  const gate = new Sprite();
  gate.anchor.x = 1;
  back.addChild(sky, roof, commuters, trainPlacement, gate);

  const platform = new TilingSprite({ texture: platformTexture });
  const tactileTexture = bakeTile(renderer, tactileTile(), TACTILE.size, TACTILE.size);
  const tactile = new TilingSprite({ texture: tactileTexture, visible: false });
  const lines = new Graphics();
  const marks = new Graphics();
  ground.addChild(platform, tactile, lines, marks);

  let drawnKey = "";
  let releaseArt: (() => void) | undefined;
  void loadStationArt().then(({ frames, release }) => {
    if (back.destroyed) {
      release();
      return;
    }
    releaseArt = release;
    const roofTexture = createRoofTile(renderer, frames);
    if (roofTexture) {
      roof.texture = roofTexture;
      roof.visible = true;
    }
    const commuterTexture = createCommuterTile(renderer, frames);
    if (commuterTexture) {
      commuters.texture = commuterTexture;
      commuters.visible = true;
    }
    if (frames.ticketGate) {
      gate.texture = frames.ticketGate;
      gate.anchor.y = frames.ticketGate.defaultAnchor?.y ?? 1;
    }
    train.setArt(frames);
    drawnKey = "";
  });

  // [絵, 視差, 画面の中央に置く絵の x, 縦長の画面で中央に置く絵の x]。
  // 縦長の画面は上の手が背景に大きくかかるので、屋根の駅名標を左の手の下から右の端に寄せる
  const layers = [
    [roof, 0.12, 290, -7],
    [commuters, 0.3, 370, 370],
  ] as const;
  let lastOutcome: BackdropFrame["outcome"];
  let outcomeAt = 0;
  return {
    back,
    ground,
    front,
    notice,
    update(frame) {
      const { width, height, ui, groundY, pxPerM, worldOriginX, outcome, nowMs } = frame;
      // 縦長の画面では、遠景と、駅の白線・乗車位置の印・放送の札を寄せる。ホームの縁・杭・スタートは校庭と同じ ui
      const sceneryUi = frame.sceneryUi ?? ui;
      if (outcome !== lastOutcome) {
        lastOutcome = outcome;
        outcomeAt = nowMs;
      }
      const motion = stationMotion(outcome, nowMs - outcomeAt);
      train.update(motion.close, outcome === "goal", motion.trainX, frame);
      notice.update(motion, { x: width / 2, y: frame.noticeY ?? 110 * ui, scale: sceneryUi });
      if (import.meta.env.DEV) {
        window.__funyaojiStation = {
          door: motion.door,
          trainX: motion.trainX,
          notice: motion.notice,
        };
      }
      const framed = frame.sceneryUi !== undefined;
      const key = `${width}|${height}|${ui}|${frame.sceneryUi}|${groundY}|${pxPerM}`;
      if (key !== drawnKey) {
        drawnKey = key;
        sky.setSize(width, height);
        sky.tileScale.set(sceneryUi);
        platform.y = groundY;
        platform.setSize(width, Math.max(0, height - groundY));
        platform.tileScale.set(ui);
        for (const [sprite] of layers) {
          const tileHeight = sprite.texture.height * sceneryUi;
          sprite.setSize(width, tileHeight);
          sprite.y = groundY - tileHeight;
          sprite.tileScale.set(sceneryUi);
        }
        gate.scale.set(pxPerM / GATE_PX_PER_M);
        trainPlacement.scale.set(pxPerM / TRAIN_PX_PER_M);

        const edgeY = groundY + 1.5 * ui;
        const whiteY = groundY + WHITE_LINE_Y * sceneryUi;
        lines
          .clear()
          .moveTo(0, edgeY)
          .lineTo(width, edgeY)
          .stroke({ color: ink, width: 3 * ui })
          .moveTo(0, whiteY)
          .lineTo(width, whiteY)
          .stroke({ color: face, width: 5 * sceneryUi });
        tactile.visible = framed;
        if (framed) {
          const { top, size, lineGap, lineWidth } = TACTILE;
          tactile.y = groundY + top * sceneryUi;
          tactile.setSize(width, size * sceneryUi);
          tactile.tileScale.set(sceneryUi);
          // ホームの内側の線（内方線）
          const innerY = tactile.y + (size + lineGap + lineWidth / 2) * sceneryUi;
          lines
            .moveTo(0, innerY)
            .lineTo(width, innerY)
            .stroke({ color: camel, width: lineWidth * sceneryUi });
        }

        marks.clear();
        drawChalkMark(marks, 0, groundY, 12 * ui, Math.max(0, height - groundY));
        for (let m = MARKS_FROM_M; m <= MARKS_TO_M; m++) {
          drawChalkMark(marks, m * pxPerM, groundY, 8 * ui, (m % 5 === 0 ? 26 : 16) * ui);
        }
        const goalX = GOAL_M * pxPerM;
        marks
          .poly([
            goalX - 8 * sceneryUi,
            whiteY - 6 * sceneryUi,
            goalX,
            whiteY - 17 * sceneryUi,
            goalX + 8 * sceneryUi,
            whiteY - 6 * sceneryUi,
          ])
          .fill(face)
          .moveTo(goalX - 14 * sceneryUi, whiteY + 5 * sceneryUi)
          .lineTo(goalX + 14 * sceneryUi, whiteY + 5 * sceneryUi)
          .stroke({ color: face, width: 3 * sceneryUi });
      }

      for (const [sprite, parallax, center, framedCenter] of layers) {
        sprite.tilePosition.x =
          width / 2 -
          (frame.sceneryUi === undefined ? center : framedCenter) * sceneryUi +
          (worldOriginX - width / 2) * parallax;
      }
      platform.tilePosition.x = worldOriginX;
      tactile.tilePosition.x = worldOriginX;
      marks.x = worldOriginX;
      gate.position.set(worldOriginX - 0.7 * pxPerM, groundY);
      trainPlacement.position.set(worldOriginX + TRAIN_DOOR_CENTER_M * pxPerM, groundY);
    },
    setBuntingVisible() {},
    setSeats() {},
    destroy() {
      train.destroy();
      notice.node.destroy({ children: true });
      if (roof.visible) roof.texture.destroy(true);
      if (commuters.visible) commuters.texture.destroy(true);
      front.destroy();
      back.destroy({ children: true });
      ground.destroy({ children: true });
      skyTexture.destroy(true);
      platformTexture.destroy(true);
      tactileTexture.destroy(true);
      releaseArt?.();
    },
  };
}
