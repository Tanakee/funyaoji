import { useId, useState, type CSSProperties, type SVGProps } from "react";
import type { Expression } from "../../screen/game/art.ts";
import { JOINT_DISPLAY, SEATS } from "../joints.ts";
import type { Joint } from "../messages.ts";
import {
  DRAW_ORDER,
  HAND,
  IMAGE_TRANSFORMS,
  PART_SIZES,
  figureBounds,
  figureHands,
  figurePose,
  stringPoint,
  type FigurePose,
} from "./pose.ts";
import "./uncle-figure.css";

const HEAD = {
  normal: new URL("./art/head-normal.webp", import.meta.url).href,
  strain: new URL("./art/head-strain.webp", import.meta.url).href,
  goal: new URL("./art/head-goal.webp", import.meta.url).href,
  fell: new URL("./art/head-fell.webp", import.meta.url).href,
};
const TORSO = new URL("./art/torso.webp", import.meta.url).href;
const LIMBS = {
  thigh: {
    base: new URL("./art/thigh.webp", import.meta.url).href,
    lines: new URL("./art/thigh-lines.webp", import.meta.url).href,
  },
  shin: {
    base: new URL("./art/shin.webp", import.meta.url).href,
    lines: new URL("./art/shin-lines.webp", import.meta.url).href,
  },
};
const HAND_SRC = new URL("./art/hand-idle.webp", import.meta.url).href;
const WRISTBAND = {
  src: new URL("./art/wristband.webp", import.meta.url).href,
  width: 199,
  height: 66,
  left: { x: 40, y: 34.5 },
  rightX: 197.5,
};
const WAVE = {
  src: new URL("./art/uncle-wave.webp", import.meta.url).href,
  width: 320,
  height: 575,
};

const EMPTY_LIMB = "#a2a7ad";
const SVG_PER_METER = 100;
const HAND_SCALE = SVG_PER_METER / HAND.pixelsPerMeter;
const BAND_SCALE = (HAND.bandRightX - HAND.bandLeft.x) / (WRISTBAND.rightX - WRISTBAND.left.x);
const BAND_X = HAND.bandLeft.x - WRISTBAND.left.x * BAND_SCALE;
const BAND_Y = HAND.bandLeft.y - WRISTBAND.left.y * BAND_SCALE;
const toDegrees = (radians: number) => (-radians * 180) / Math.PI;

interface UncleFigureProps {
  pose: FigurePose | "wave";
  face?: Expression;
  rig?: "none" | "tied" | "cut";
  tied?: number;
  highlight?: Joint;
  swing?: boolean;
  enter?: boolean;
  className?: string;
}

function Tint({ id, color }: { id: string; color: string }) {
  const r = Number.parseInt(color.slice(1, 3), 16) / 255;
  const g = Number.parseInt(color.slice(3, 5), 16) / 255;
  const b = Number.parseInt(color.slice(5, 7), 16) / 255;
  return (
    <filter id={id} colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values={`${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`} />
    </filter>
  );
}

function FigureImage(props: SVGProps<SVGImageElement>) {
  return <image {...props} {...{ decoding: "async" }} />;
}

function Thread({ path, color, draw }: { path: string; color: string; draw?: boolean }) {
  return (
    <g className="uncle-thread" data-draw={draw || undefined}>
      <path d={path} pathLength="1" vectorEffect="non-scaling-stroke" />
      <path d={path} pathLength="1" vectorEffect="non-scaling-stroke" stroke={color} />
    </g>
  );
}

export function UncleHead({ face, className }: { face: Expression; className?: string }) {
  return (
    <img
      className={className}
      src={HEAD[face]}
      width={PART_SIZES.head.width}
      height={PART_SIZES.head.height}
      decoding="async"
      alt=""
    />
  );
}

export function UncleFigure({
  pose,
  face = "normal",
  rig = "none",
  tied = SEATS.length,
  highlight,
  swing,
  enter,
  className,
}: UncleFigureProps) {
  const id = useId();
  const [enteredOnMount] = useState(enter ?? false);
  const [tiedOnMount] = useState(tied);
  const classes = className ? `uncle-figure ${className}` : "uncle-figure";

  if (pose === "wave") {
    return (
      <div className={classes}>
        <img
          className="uncle-wave"
          src={WAVE.src}
          width={WAVE.width}
          height={WAVE.height}
          decoding="async"
          alt=""
        />
      </div>
    );
  }

  const parts = figurePose(pose);
  const bounds = figureBounds(parts);
  const hands = figureHands(parts)
    .filter(({ joint }) => (highlight ? highlight === joint : rig !== "none"))
    .map(({ joint, index, pinch, mirrored }) => {
      const attachment = stringPoint(parts, joint);
      const seatDelay = index * 120;
      const startsConnected = Boolean(highlight) || index < tiedOnMount;
      return {
        joint,
        color: JOINT_DISPLAY[joint].color,
        x: pinch.x * SVG_PER_METER,
        y: -pinch.y * SVG_PER_METER,
        endX: attachment.x * SVG_PER_METER,
        endY: -attachment.y * SVG_PER_METER,
        direction: mirrored ? -1 : 1,
        connected: rig !== "cut" && (Boolean(highlight) || index < tied),
        draw: enteredOnMount || !startsConnected,
        style: {
          "--uncle-seat-delay": `${seatDelay}ms`,
          "--uncle-tie-delay": enteredOnMount && startsConnected ? `${seatDelay + 500}ms` : "0ms",
        } as CSSProperties,
      };
    });

  const left =
    Math.min(
      bounds.left * SVG_PER_METER,
      ...hands.map(
        ({ x, direction }) =>
          x - HAND_SCALE * (direction === 1 ? HAND.pinch.x : HAND.width - HAND.pinch.x),
      ),
    ) - 5;
  const right =
    Math.max(
      bounds.right * SVG_PER_METER,
      ...hands.map(
        ({ x, direction }) =>
          x + HAND_SCALE * (direction === 1 ? HAND.width - HAND.pinch.x : HAND.pinch.x),
      ),
    ) + 5;
  const top =
    Math.min(
      -bounds.top * SVG_PER_METER,
      ...hands.map(({ y }) => y - (HAND.pinch.y - HAND.wristY) * HAND_SCALE),
    ) - 3;
  const bottom = -bounds.bottom * SVG_PER_METER + 6;

  return (
    <div className={classes} data-swing={swing || undefined}>
      <svg
        aria-hidden="true"
        viewBox={`${left} ${top} ${right - left} ${bottom - top}`}
        preserveAspectRatio="xMidYMin meet"
        data-enter={enteredOnMount || undefined}
      >
        <defs>
          <Tint id={`${id}-empty`} color={EMPTY_LIMB} />
          {SEATS.map((joint) => (
            <Tint key={joint} id={`${id}-${joint}`} color={JOINT_DISPLAY[joint].color} />
          ))}
        </defs>
        {rig === "cut" && (
          <ellipse
            className="uncle-shadow"
            cx={((bounds.left + bounds.right) / 2) * SVG_PER_METER}
            cy={0}
            rx={((bounds.right - bounds.left) / 2) * SVG_PER_METER}
            ry={5}
          />
        )}
        {DRAW_ORDER.map((layer) => {
          const { part, slot } = layer;
          const joint = "joint" in layer ? layer.joint : undefined;
          const p = parts[part];
          const placement = IMAGE_TRANSFORMS[slot];
          const size = PART_SIZES[slot];
          const image = {
            x: -placement.anchorX * size.width * placement.scaleX * SVG_PER_METER,
            y: placement.anchorY * size.height * placement.scaleY * SVG_PER_METER,
            width: size.width * placement.scaleX * SVG_PER_METER,
            height: -size.height * placement.scaleY * SVG_PER_METER,
          };
          const colored = highlight
            ? joint === highlight
            : rig !== "cut" &&
              (rig !== "tied" || (joint !== undefined && SEATS.indexOf(joint) < tied));
          return (
            <g
              key={`${part}-${slot}`}
              transform={`translate(${p.x * SVG_PER_METER} ${-p.y * SVG_PER_METER}) rotate(${toDegrees(p.rot)})`}
              opacity={highlight && joint !== highlight ? 0.28 : undefined}
            >
              <g
                transform={`translate(${placement.x * SVG_PER_METER} ${-placement.y * SVG_PER_METER}) rotate(${toDegrees(placement.rotation)})`}
              >
                {slot === "thigh" || slot === "shin" ? (
                  <>
                    <FigureImage {...image} href={LIMBS[slot].base} filter={`url(#${id}-empty)`} />
                    <FigureImage
                      {...image}
                      href={LIMBS[slot].base}
                      filter={`url(#${id}-${joint})`}
                      className="uncle-limb-color"
                      opacity={colored ? 1 : 0}
                    />
                    <FigureImage {...image} href={LIMBS[slot].lines} />
                  </>
                ) : (
                  <FigureImage {...image} href={slot === "head" ? HEAD[face] : TORSO} />
                )}
              </g>
            </g>
          );
        })}
        {hands.map(({ joint, color, x, y, endX, endY, connected, draw, style }) => (
          <g key={joint} style={style}>
            {connected ? (
              <Thread key="tied" path={`M${x} ${y} L${endX} ${endY}`} color={color} draw={draw} />
            ) : (
              <g className="uncle-hand-enter">
                <Thread
                  path={rig === "cut" ? `M${x} ${y} c 1 9 -4 15 -2 26` : `M${x} ${y} q -4 16 3 30`}
                  color={color}
                />
              </g>
            )}
            {rig === "cut" && <Thread path={`M${endX} ${endY} q -4 5 -1 12`} color={color} />}
          </g>
        ))}
        {hands.map(
          ({ joint, color, endX, endY, connected, draw, style }) =>
            (connected || rig === "cut") && (
              <circle
                key={joint}
                className="uncle-knot"
                data-pop={connected && draw ? true : undefined}
                style={style}
                cx={endX}
                cy={endY}
                r={3.5}
                fill={color}
                vectorEffect="non-scaling-stroke"
              />
            ),
        )}
        {hands.map(({ joint, x, y, direction, style }) => (
          <g key={joint} className="uncle-hand-enter" style={style}>
            <g
              transform={`translate(${x} ${y}) scale(${direction * HAND_SCALE} ${HAND_SCALE}) translate(${-HAND.pinch.x} ${-HAND.pinch.y})`}
            >
              <FigureImage href={HAND_SRC} width={HAND.width} height={HAND.height} />
              <FigureImage
                href={WRISTBAND.src}
                x={BAND_X}
                y={BAND_Y}
                width={WRISTBAND.width * BAND_SCALE}
                height={WRISTBAND.height * BAND_SCALE}
                filter={`url(#${id}-${joint})`}
              />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}
