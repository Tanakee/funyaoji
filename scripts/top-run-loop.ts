// トップのページ（/）の遊び方の3コマ目で、4人の糸でおじさんが走るループの絵と動きを書き出す（docs/screens.md の「トップ」）。
// トップは JavaScript を読まないので、お手本の歩き方（demoGait）の1周期を、部位ごとの CSS のキーフレームにして焼き込む。
// 部位の画像の置き方は、スクリーンとスマホのおじさんの絵（src/shared/uncle-figure/）と同じ値を使う。
// 使い方：node scripts/top-run-loop.ts
//   index.html の run-loop:start〜run-loop:end のあいだと、src/top/run-loop.css を書き直し、フォーマッターにかける。
//   おじさんの部品の絵の置き方（uncle-art/placement.ts）や、関節の値（body.ts）を変えたら流し直す
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { imagePointInPart, type ArtSlot } from "../src/screen/game/art.ts";
import { DEMO_GAIT } from "../src/screen/game/ai/gait.ts";
import { JOINT_SPECS, type PartName, type Pose } from "../src/screen/game/body.ts";
import { demoGait } from "../src/screen/game/demo.ts";
import { UNCLE_PLACEMENT } from "../src/screen/game/uncle-art/placement.ts";
import { SEATS } from "../src/shared/joints.ts";
import type { Joint } from "../src/shared/messages.ts";
import {
  DRAW_ORDER,
  HAND,
  IMAGE_TRANSFORMS,
  PART_SIZES,
  stringPoint,
} from "../src/shared/uncle-figure/pose.ts";

const ROOT = new URL("../", import.meta.url);

/** ループの長さ（秒）。お手本の周期は 2.16 秒。絵の中では足を止めずに走って見えるよう、少し速くする */
const LOOP_SEC = 1.6;
/** 1周期のキーフレームの数。糸の先は、キーフレームのあいだを直線で動くので、少ないと部位から離れる */
const FRAMES = 24;
/** コマの大きさ（SVG の単位）と、1m の長さ・地面の高さ・おじさんの胴の横の位置 */
const VIEW = { width: 380, height: 300 };
const PER_METER = 102;
const GROUND_Y = 280;
const TORSO_X = 214;
/** 前のめりの角度（rad。反時計回りが +） */
const LEAN = -0.16;
/** 手の指先の高さ（SVG の単位、入力 0 のとき）と、入力 1 で手が上がる高さ。頭の横に下ろし、手首の布をコマの中に出す */
const HAND_Y = 104;
const HAND_RISE = 22;
/** 手の指先の横の位置（胴の中心からの m）。並びは画面の上の席と同じ（左ひざ・左もも・右ひざ・右もも） */
const HAND_X = [-0.98, -0.52, 0.56, 1.02] as const;
/** 糸の線の長さ。この長さの線を、指先から付け所までの長さに伸び縮みさせる。長さ 1 の線を大きく伸ばすと、ブラウザが線の端をぼかす */
const STRING_BASE = 200;
/** 頭の画像。走るので力んだ顔 */
const HEAD_SRC = "/src/shared/uncle-figure/art/head-strain.webp";

const ART = "/src/shared/uncle-figure/art";
const LIMB_SRC = {
  thigh: { base: `${ART}/thigh.webp`, lines: `${ART}/thigh-lines.webp` },
  shin: { base: `${ART}/shin.webp`, lines: `${ART}/shin-lines.webp` },
};
// 手首の布の絵（src/shared/uncle-figure/UncleFigure.tsx の WRISTBAND と同じ値）
const WRISTBAND = { width: 199, height: 66, left: { x: 40, y: 34.5 }, rightX: 197.5 };

const CLASS: Record<Joint, string> = {
  leftKnee: "left-knee",
  leftHip: "left-hip",
  rightKnee: "right-knee",
  rightHip: "right-hip",
};

interface Point {
  x: number;
  y: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const deg = (rad: number) => r1((-rad * 180) / Math.PI);
const svgX = (x: number) => TORSO_X + x * PER_METER;
const svgY = (y: number) => GROUND_Y - y * PER_METER;

function rotate({ x, y }: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

function worldPoint(pose: Pose, point: Point): Point {
  const offset = rotate(point, pose.rot);
  return { x: pose.x + offset.x, y: pose.y + offset.y };
}

function imageCorners(pose: Pose, slot: ArtSlot): Point[] {
  return [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ].map(([u, v]) =>
    worldPoint(pose, imagePointInPart(UNCLE_PLACEMENT[slot], PART_SIZES[slot], slot, u!, v!)),
  );
}

/** お手本の入力で、t 秒のときの部位の姿勢。いちばん低い足の裏が地面（y = 0）に着く */
function runPose(t: number) {
  const inputs = demoGait(t);
  const angle = (joint: Joint) => {
    const [lo, hi] = JOINT_SPECS[joint].range;
    return lo + (hi - lo) * inputs[joint];
  };
  const child = (parent: Pose, joint: Joint): Pose => {
    const spec = JOINT_SPECS[joint];
    const anchor = worldPoint(parent, spec.parentAnchor);
    const rot = parent.rot + angle(joint);
    const offset = rotate(spec.childAnchor, rot);
    return { x: anchor.x - offset.x, y: anchor.y - offset.y, rot };
  };
  const torso: Pose = { x: 0, y: 0, rot: LEAN };
  const rightThigh = child(torso, "rightHip");
  const leftThigh = child(torso, "leftHip");
  const parts: Record<PartName, Pose> = {
    torso,
    rightThigh,
    leftThigh,
    rightShin: child(rightThigh, "rightKnee"),
    leftShin: child(leftThigh, "leftKnee"),
  };
  const bottom = Math.min(
    ...[...imageCorners(parts.rightShin, "shin"), ...imageCorners(parts.leftShin, "shin")].map(
      ({ y }) => y,
    ),
  );
  for (const part of Object.values(parts)) part.y -= bottom;
  return { parts, inputs };
}

const frames = Array.from({ length: FRAMES }, (_, i) => runPose((i / FRAMES) * DEMO_GAIT.T));

/** 1つの要素の、1周期の transform。最後に最初の形へ戻す */
function keyframes(name: string, at: (frame: (typeof frames)[number]) => string) {
  const steps = [...frames, frames[0]!].map(
    (frame, i) => `  ${r1((i / FRAMES) * 100)}% { transform: ${at(frame)}; }`,
  );
  return `@keyframes ${name} {\n${steps.join("\n")}\n}`;
}

// 止めたとき（prefers-reduced-motion）に見せる形。2本のももがいちばん開いた所
const still = frames.reduce((best, frame) =>
  Math.abs(frame.parts.rightThigh.rot - frame.parts.leftThigh.rot) >
  Math.abs(best.parts.rightThigh.rot - best.parts.leftThigh.rot)
    ? frame
    : best,
);

const partTransform = (pose: Pose) =>
  `translate(${r1(svgX(pose.x))}px, ${r1(svgY(pose.y))}px) rotate(${deg(pose.rot)}deg)`;

function handPoint(index: number, frame: (typeof frames)[number]): Point {
  const joint = SEATS[index]!;
  return {
    x: svgX(HAND_X[index]!),
    y: HAND_Y - HAND_RISE * frame.inputs[joint],
  };
}

function stringTransform(index: number, frame: (typeof frames)[number]) {
  const from = handPoint(index, frame);
  const end = stringPoint(frame.parts, SEATS[index]!);
  const to = { x: svgX(end.x), y: svgY(end.y) };
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return `translate(${r1(from.x)}px, ${r1(from.y)}px) rotate(${r1(angle)}deg) scaleX(${Math.round((length / STRING_BASE) * 1000) / 1000})`;
}

function knotTransform(index: number, frame: (typeof frames)[number]) {
  const end = stringPoint(frame.parts, SEATS[index]!);
  return `translate(${r1(svgX(end.x))}px, ${r1(svgY(end.y))}px)`;
}

const handTransform = (index: number, frame: (typeof frames)[number]) => {
  const { x, y } = handPoint(index, frame);
  return `translate(${r1(x)}px, ${r1(y)}px)`;
};

// ---- SVG ----
const indent = "            ";
const svg: string[] = [];
const push = (line: string) => svg.push(indent + line);

// 地面と、走って見せる線
push(
  `<rect class="ground" x="0" y="${GROUND_Y}" width="${VIEW.width}" height="${VIEW.height - GROUND_Y}" />`,
);
push(`<path class="track" d="M-60 ${GROUND_Y + 9}H${VIEW.width + 60}" />`);
push(`<path class="speed" d="M12 128h46M24 154h40M8 180h50" />`);

// 糸（おじさんの後ろ）。決まった長さの線を、指先から部位の付け所へ回して伸び縮みさせる
push(`<g class="strings">`);
SEATS.forEach((joint) => {
  push(`  <g class="run-string-${CLASS[joint]}">`);
  push(
    `    <path class="string-outline" d="M0 0H${STRING_BASE}" vector-effect="non-scaling-stroke" />`,
  );
  push(
    `    <path class="string" d="M0 0H${STRING_BASE}" vector-effect="non-scaling-stroke" style="stroke: var(--seat-${CLASS[joint]})" />`,
  );
  push(`  </g>`);
});
push(`</g>`);

// おじさん。部位ごとに、胴の中心・関節の位置へ動かして回す。画像の置き方は UncleFigure と同じ
const partClass: Record<PartName, string> = {
  torso: "run-torso",
  leftThigh: "run-left-thigh",
  leftShin: "run-left-shin",
  rightThigh: "run-right-thigh",
  rightShin: "run-right-shin",
};
let openPart: PartName | undefined;
for (const layer of DRAW_ORDER) {
  const { part, slot } = layer;
  const joint = "joint" in layer ? layer.joint : undefined;
  if (openPart !== part) {
    if (openPart) push(`</g>`);
    push(`<g class="${partClass[part]}">`);
    openPart = part;
  }
  const placement = IMAGE_TRANSFORMS[slot];
  const size = PART_SIZES[slot];
  const image = {
    x: r1(-placement.anchorX * size.width * placement.scaleX * PER_METER),
    y: r1(placement.anchorY * size.height * placement.scaleY * PER_METER),
    width: r1(size.width * placement.scaleX * PER_METER),
    height: r1(-size.height * placement.scaleY * PER_METER),
  };
  const box = `x="${image.x}" y="${image.y}" width="${image.width}" height="${image.height}"`;
  const inner = `translate(${r1(placement.x * PER_METER)} ${r1(-placement.y * PER_METER)}) rotate(${deg(placement.rotation)})`;
  push(`  <g transform="${inner}">`);
  if ((slot === "thigh" || slot === "shin") && joint) {
    push(`    <image href="${LIMB_SRC[slot].base}" ${box} filter="url(#tint-${CLASS[joint]})" />`);
    push(`    <image href="${LIMB_SRC[slot].lines}" ${box} />`);
  } else {
    push(`    <image href="${slot === "head" ? HEAD_SRC : `${ART}/torso.webp`}" ${box} />`);
  }
  push(`  </g>`);
}
push(`</g>`);

// 糸の付け所の玉。糸はおじさんの後ろを通るので、どこに付くかを手前の玉で見せる
SEATS.forEach((joint) => {
  push(
    `<circle class="knot run-knot-${CLASS[joint]}" r="4.5" style="fill: var(--seat-${CLASS[joint]})" />`,
  );
});

// 操り人形師の手。右の脚の2本は、左右を反転した右手。腕はコマの上の端からはみ出させる
const handScale = PER_METER / HAND.pixelsPerMeter;
const bandScale = (HAND.bandRightX - HAND.bandLeft.x) / (WRISTBAND.rightX - WRISTBAND.left.x);
const band = {
  x: r1(HAND.bandLeft.x - WRISTBAND.left.x * bandScale),
  y: r1(HAND.bandLeft.y - WRISTBAND.left.y * bandScale),
  width: r1(WRISTBAND.width * bandScale),
  height: r1(WRISTBAND.height * bandScale),
};
SEATS.forEach((joint, index) => {
  const direction = index >= 2 ? -1 : 1;
  push(`<g class="run-hand-${CLASS[joint]}">`);
  push(
    `  <g transform="scale(${r1(direction * handScale * 1000) / 1000} ${r1(handScale * 1000) / 1000}) translate(${-HAND.pinch.x} ${-HAND.pinch.y})">`,
  );
  push(`    <image href="${ART}/hand-idle.webp" width="${HAND.width}" height="${HAND.height}" />`);
  push(
    `    <image href="${ART}/wristband.webp" x="${band.x}" y="${band.y}" width="${band.width}" height="${band.height}" filter="url(#tint-${CLASS[joint]})" />`,
  );
  push(`  </g>`);
  push(`</g>`);
});

const htmlPath = new URL("index.html", ROOT);
const html = readFileSync(htmlPath, "utf8");
const START = "<!-- run-loop:start -->";
const END = "<!-- run-loop:end -->";
const from = html.indexOf(START);
const to = html.indexOf(END);
if (from < 0 || to < from) throw new Error("index.html に run-loop:start と run-loop:end が無い");
writeFileSync(
  htmlPath,
  `${html.slice(0, from + START.length)}\n${indent}<!-- scripts/top-run-loop.ts が書く。手で直さない -->\n${svg.join("\n")}\n${indent}${html.slice(to)}`,
);

// ---- CSS ----
// 足が地面を後ろへ送る速さ（SVG の単位/秒）。地面の線の点線を同じ速さで流す
const stanceSpeed = (() => {
  let distance = 0;
  for (let i = 0; i < FRAMES; i++) {
    const a = frames[i]!.parts;
    const b = frames[(i + 1) % FRAMES]!.parts;
    const lowest = (parts: typeof a) =>
      parts.rightShin.y < parts.leftShin.y ? "rightShin" : "leftShin";
    const foot = lowest(a);
    if (foot !== lowest(b)) continue;
    distance += Math.max(0, a[foot].x - b[foot].x);
  }
  return (distance * PER_METER) / LOOP_SEC;
})();
const dashCount = Math.max(1, Math.round((stanceSpeed * LOOP_SEC) / 44));
const dashPeriod = r1((stanceSpeed * LOOP_SEC) / dashCount);

const css: string[] = [
  "/* トップの遊び方の3コマ目で、おじさんが走るループ。scripts/top-run-loop.ts が書く。手で直さない */",
  '.run [class*="run-"] {',
  "  transform-box: view-box;",
  "  transform-origin: 0 0;",
  `  animation-duration: ${LOOP_SEC}s;`,
  "  animation-timing-function: linear;",
  "  animation-iteration-count: infinite;",
  "}",
  ".run .track {",
  `  stroke-dasharray: ${r1(dashPeriod * 0.55)} ${r1(dashPeriod * 0.45)};`,
  `  animation: run-track ${r1(LOOP_SEC / dashCount)}s linear infinite;`,
  "}",
  `@keyframes run-track {\n  to { stroke-dashoffset: ${dashPeriod}; }\n}`,
];
const rule = (
  selector: string,
  name: string,
  base: string,
  frame: (f: (typeof frames)[number]) => string,
) => {
  css.push(`.${selector} {\n  transform: ${base};\n  animation-name: ${name};\n}`);
  css.push(keyframes(name, frame));
};
for (const [part, selector] of Object.entries(partClass) as [PartName, string][]) {
  rule(selector, selector, partTransform(still.parts[part]), (f) => partTransform(f.parts[part]));
}
SEATS.forEach((joint, index) => {
  const s = `run-string-${CLASS[joint]}`;
  rule(s, s, stringTransform(index, still), (f) => stringTransform(index, f));
  const k = `run-knot-${CLASS[joint]}`;
  rule(k, k, knotTransform(index, still), (f) => knotTransform(index, f));
  const h = `run-hand-${CLASS[joint]}`;
  rule(h, h, handTransform(index, still), (f) => handTransform(index, f));
});
css.push(
  '@media (prefers-reduced-motion: reduce) {\n  .run [class*="run-"],\n  .run .track {\n    animation: none;\n  }\n}',
);
writeFileSync(new URL("src/top/run-loop.css", ROOT), `${css.join("\n")}\n`);

// 書いたファイルを、リポジトリのフォーマッターにかける（npm run check がフォーマットを見るため）
execFileSync("npx", ["vp", "fmt", "index.html", "src/top/run-loop.css"], {
  cwd: ROOT,
  stdio: "ignore",
});

console.log(
  `書いた：index.html（run-loop）、src/top/run-loop.css。地面の線 ${dashCount} 本・${r1(stanceSpeed)}/秒`,
);
