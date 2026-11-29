import { useLayoutEffect, useRef, type CSSProperties, type Ref } from "react";
import type { Joint } from "../shared/messages.ts";
import { JOINT_LABELS } from "./joints.ts";
import {
  FINGER_X,
  FIXED_THIGH_TRANSFORM,
  PART_SCALE,
  SCALE_X,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  Y0,
  Y90,
  fingerY,
  legGeometry,
  nextHandPose,
  threadTransform,
  tiltFraction,
  type HandPose,
} from "./puppeteer.ts";
import { useTiltFrame } from "./useTiltFrame.ts";
import "./puppeteer.css";

const ART = {
  handIdle: new URL("./puppeteer/hand-idle.webp", import.meta.url).href,
  handPull: new URL("./puppeteer/hand-pull.webp", import.meta.url).href,
  armIdle: new URL("./puppeteer/arm-idle.webp", import.meta.url).href,
  armPull: new URL("./puppeteer/arm-pull.webp", import.meta.url).href,
  bandFill: new URL("./puppeteer/band-fill.webp", import.meta.url).href,
  bandLines: new URL("./puppeteer/band-lines.webp", import.meta.url).href,
  thighFill: new URL("./puppeteer/thigh-fill.webp", import.meta.url).href,
  thighLines: new URL("./puppeteer/thigh-lines.webp", import.meta.url).href,
  shinFill: new URL("./puppeteer/shin-fill.webp", import.meta.url).href,
  shinLines: new URL("./puppeteer/shin-lines.webp", import.meta.url).href,
};

let preloaded = false;
export function preloadPuppeteerArt(): void {
  if (preloaded || typeof window === "undefined") return;
  preloaded = true;
  for (const url of Object.values(ART)) {
    const image = new Image();
    image.src = url;
  }
}

const HAND_SCALE = 0.5;
const ARM_HEIGHT = 640;
const HANDS = {
  idle: {
    hand: ART.handIdle,
    arm: ART.armIdle,
    width: 203,
    height: 396,
    finger: { x: 86, y: 386 },
    wrist: { left: 47, right: 138, y: 48 },
  },
  pull: {
    hand: ART.handPull,
    arm: ART.armPull,
    width: 220,
    height: 342,
    finger: { x: 109, y: 337 },
    wrist: { left: 59, right: 149, y: 48 },
  },
};
const BAND = { width: 199, height: 66, left: 40, right: 197.5, y: 34.5 };
export const THIGH = { width: 140, height: 376, fill: ART.thighFill, lines: ART.thighLines };
export const SHIN = { width: 173, height: 293, fill: ART.shinFill, lines: ART.shinLines };

function TintedArt({ fill, lines }: { fill: string; lines: string }) {
  const mask = `url("${fill}")`;
  return (
    <>
      <div className="puppet-fill" style={{ maskImage: mask, WebkitMaskImage: mask }} />
      <img className="puppet-lines" src={lines} alt="" />
    </>
  );
}

// ひとりで遊ぶページの関節のボタン（src/screen/ui/SoloPuppet.tsx）も、この手と部位の絵を使う
export function Pose({ pose }: { pose: HandPose }) {
  const { hand, arm, width, height, finger, wrist } = HANDS[pose];
  const handWidth = width * HAND_SCALE;
  // どちらの絵でも、糸をつまむ位置を手のグループの原点にそろえる。
  const offset = `translate(${-finger.x * HAND_SCALE}px, ${-finger.y * HAND_SCALE}px)`;
  const bandScale = (1.12 * (wrist.right - wrist.left) * HAND_SCALE) / (BAND.right - BAND.left);
  const bandX =
    ((wrist.left + wrist.right) * HAND_SCALE - (BAND.left + BAND.right) * bandScale) / 2;
  const bandY = wrist.y * HAND_SCALE - BAND.y * bandScale;

  return (
    <div className={`puppet-pose puppet-pose-${pose}`} style={{ transform: offset }}>
      <img
        src={arm}
        alt=""
        style={{
          width: handWidth,
          height: ARM_HEIGHT,
          // 継ぎ目が見えないように前腕と手を1px重ねる。
          transform: `translateY(${1 - ARM_HEIGHT}px)`,
        }}
      />
      <img src={hand} alt="" style={{ width: handWidth, height: height * HAND_SCALE }} />
      <div
        className="puppet-band"
        style={{
          width: BAND.width * bandScale,
          height: BAND.height * bandScale,
          transform: `translate(${bandX}px, ${bandY}px)`,
        }}
      >
        <TintedArt fill={ART.bandFill} lines={ART.bandLines} />
      </div>
    </div>
  );
}

export function LegPart({
  art,
  faint = false,
  transform,
  elementRef,
}: {
  art: typeof THIGH;
  faint?: boolean;
  transform?: string;
  elementRef?: Ref<HTMLDivElement>;
}) {
  const style: CSSProperties = {
    width: art.width * PART_SCALE,
    height: art.height * PART_SCALE,
    transform,
  };

  const className = [elementRef && "puppet-part-moving", faint && "puppet-part-faint"]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={className} ref={elementRef} style={style}>
      <TintedArt fill={art.fill} lines={art.lines} />
    </div>
  );
}

const LABEL_X = SCALE_X - 16;
const SCALE_PATH = [
  `M${SCALE_X} ${Y90} V${Y0}`,
  ...[Y90, Y0].map((y) => `M${SCALE_X - 12} ${y} H${SCALE_X + 12}`),
  ...[0.25, 0.5, 0.75].map((t) => `M${SCALE_X - 7} ${fingerY(t)} H${SCALE_X + 7}`),
].join(" ");

function PuppetScale({ camera }: { camera: boolean }) {
  return (
    <svg width={STAGE_WIDTH} height={STAGE_HEIGHT} viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}>
      <g className="playing-scale">
        <path d={SCALE_PATH} />
        {camera ? (
          <>
            <text x={LABEL_X} y={Y90 + 6}>
              曲げる
            </text>
            <text x={LABEL_X} y={Y0 + 6}>
              伸ばす
            </text>
          </>
        ) : (
          <>
            <text x={LABEL_X} y={Y90 - 4}>
              立てる
              <tspan x={LABEL_X} dy="20">
                90度
              </tspan>
            </text>
            <text x={LABEL_X} y={Y0 - 4}>
              寝かせる
              <tspan x={LABEL_X} dy="20">
                0度
              </tspan>
            </text>
          </>
        )}
      </g>
    </svg>
  );
}

export function PuppeteerDiagram({ joint, camera }: { joint: Joint; camera: boolean }) {
  const fit = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const thigh = useRef<HTMLDivElement>(null);
  const shin = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const hand = useRef<HTMLDivElement>(null);
  const pose = useRef<HandPose>("idle");
  const hip = JOINT_LABELS[joint].hip;
  const mirror = joint === "rightHip" || joint === "rightKnee" ? " scaleX(-1)" : "";

  useLayoutEffect(() => {
    const wrapper = fit.current!;
    const element = stage.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const scale = Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT);
      element.style.transform = `translateX(${(width - STAGE_WIDTH * scale) / 2}px) scale(${scale})`;
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  useTiltFrame((angle) => {
    const t = tiltFraction(angle);
    const y = fingerY(t);
    const leg = legGeometry(joint, t);
    marker.current!.style.transform = `translateY(${y - 1.25}px)`;
    if (hip) thigh.current!.style.transform = leg.thigh;
    shin.current!.style.transform = leg.shin;
    thread.current!.style.transform = threadTransform(y, leg.attach);
    const handElement = hand.current!;
    handElement.style.transform = `translate(${FINGER_X}px, ${y}px)${mirror}`;

    const next = nextHandPose(pose.current, t);
    if (next !== pose.current) {
      pose.current = next;
      handElement.dataset.pose = next;
    }
  });

  return (
    <div className="puppet-fit" ref={fit}>
      <div
        className="puppet-stage"
        ref={stage}
        style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
        role="img"
        aria-label={
          camera
            ? "担当の糸と指の曲げの目盛り。曲げると糸が引かれ、伸ばすとゆるむ"
            : "担当の糸と傾きの目盛り。立てると90度、寝かせると0度"
        }
      >
        <PuppetScale camera={camera} />
        <div
          className="puppet-marker"
          ref={marker}
          style={{ left: SCALE_X, width: FINGER_X - SCALE_X }}
        />
        {/* 担当でない部位を先に置き、担当の部位の下に隠す */}
        {hip ? <LegPart art={SHIN} faint elementRef={shin} /> : null}
        <LegPart
          art={THIGH}
          faint={!hip}
          transform={hip ? undefined : FIXED_THIGH_TRANSFORM}
          elementRef={hip ? thigh : undefined}
        />
        {hip ? null : <LegPart art={SHIN} elementRef={shin} />}
        <div className="puppet-thread" ref={thread} />
        <div className="puppet-hand" ref={hand} data-pose="idle">
          <Pose pose="idle" />
          <Pose pose="pull" />
        </div>
      </div>
    </div>
  );
}
