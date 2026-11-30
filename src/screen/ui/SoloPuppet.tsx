import { useEffect, useLayoutEffect, useRef } from "react";
import { LegPart, Pose, SHIN, THIGH } from "../../phone/PuppeteerDiagram.tsx";
import {
  FINGER_X,
  FIXED_THIGH_TRANSFORM,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  legGeometry,
  nextHandPose,
  threadTransform,
  type HandPose,
} from "../../phone/puppeteer.ts";
import { JOINT_DISPLAY } from "../../shared/joints.ts";
import type { Joint } from "../../shared/messages.ts";
import { PRESSED_INPUT, RELEASED_INPUT } from "../game/keyboard.ts";
import type { ScreenSession } from "./session.ts";

/**
 * スマホのプレイ中（P5）の絵の、札に見せる所（P5 の 320×608 の座標）。左の目盛りは省き、手首の布から足先までを入れる。
 * 引いた手の手首の布（上の端が y 120 ほど）と、ひざを伸ばしたときの靴先・糸の先（下は y 606 ほど、右は x 322 ほど）が枠に触れないよう、上と下に余白を取る。
 * 札の窓には、これが収まる大きさで下の真ん中にそろえて置く。窓が縦に長いときは、上に腕が伸びる
 */
const CROP = { x: 98, y: 106, width: 228, height: 518 };
/** 指先の高さ。P5 より動く幅を狭め、引いたときも手首の布が窓に入るようにする */
const FINGER_Y = { released: 345, pressed: 282 };
/** 糸の箱の高さ（px）。札では絵を 3 分の 1 ほどに縮めるので、P5 の 1px の箱では糸の先が部位より下まで伸びて見える（threadTransform） */
const THREAD_BOX = 100;

const isHip = (joint: Joint) => joint.endsWith("Hip");
const isRight = (joint: Joint) => joint.startsWith("right");

/** 入力（0〜1）から、手の上がり具合（0〜1）。押したときの入力（ももは 0.8、ひざは 0.5）でいちばん上にする */
function handLift(joint: Joint, input: number): number {
  const kind = isHip(joint) ? "hip" : "knee";
  const released = RELEASED_INPUT[kind];
  return Math.min(1, Math.max(0, (input - released) / (PRESSED_INPUT[kind] - released)));
}

function handTransform(joint: Joint, lift: number): string {
  const y = FINGER_Y.released - lift * (FINGER_Y.released - FINGER_Y.pressed);
  // 右の関節は、スクリーンの上の手と同じに、左右を返した手にする
  return `translate(${FINGER_X}px, ${y}px)${isRight(joint) ? " scaleX(-1)" : ""}`;
}

/**
 * 関節のボタンの中の絵。上から下りた手が糸で部位を吊る（4人で遊ぶときのスマホのプレイ中と同じ絵）。
 * live（案 a）は、毎フレーム関節の入力を読み、手の高さと部位の角度を合わせる。お手本で動いているときも動く。
 * live でない（案 b）は、糸と相方の部位を省き、押している間だけ引いた手の絵に替える
 */
export function SoloPuppet({
  session,
  joint,
  live,
}: {
  session: ScreenSession;
  joint: Joint;
  live: boolean;
}) {
  const fit = useRef<HTMLSpanElement>(null);
  const stage = useRef<HTMLSpanElement>(null);
  const thigh = useRef<HTMLDivElement>(null);
  const shin = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const hand = useRef<HTMLDivElement>(null);
  const hip = isHip(joint);

  useLayoutEffect(() => {
    const wrapper = fit.current!;
    const element = stage.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const scale = Math.min(width / CROP.width, height / CROP.height);
      const x = (width - CROP.width * scale) / 2 - CROP.x * scale;
      const y = height - (CROP.y + CROP.height) * scale;
      element.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let pose: HandPose = "idle";
    let drawn: number | undefined;
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick);
      // b は押しているかどうかの2つだけ。CSS の transition でつなぐ
      const input = live
        ? session.readInput(joint)
        : (session.isKeyHeld(joint) ? PRESSED_INPUT : RELEASED_INPUT)[hip ? "hip" : "knee"];
      if (input === drawn) return;
      drawn = input;
      const lift = handLift(joint, input);
      const handElement = hand.current!;
      handElement.style.transform = handTransform(joint, lift);
      const next = live ? nextHandPose(pose, lift) : lift > 0.5 ? "pull" : "idle";
      if (next !== pose) {
        pose = next;
        handElement.dataset.pose = next;
      }
      if (!live) return;
      const leg = legGeometry(joint, input);
      if (hip) thigh.current!.style.transform = leg.thigh;
      shin.current!.style.transform = leg.shin;
      const y = FINGER_Y.released - lift * (FINGER_Y.released - FINGER_Y.pressed);
      thread.current!.style.transform = threadTransform(y, leg.attach, THREAD_BOX);
    });
    return () => cancelAnimationFrame(frame);
  }, [session, joint, live, hip]);

  // 案 b の部位は動かさない。ももは少し前に振り、ひざは少し曲げた形で止めて置く
  const still = legGeometry(joint, hip ? 0.55 : 0.35);

  return (
    <span className="solo-puppet" ref={fit} aria-hidden="true">
      <span
        className="puppet-stage solo-puppet-stage"
        ref={stage}
        style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
      >
        {live ? (
          <>
            {/* 担当でない部位を先に置き、担当の部位の下に隠す（P5 と同じ） */}
            {hip ? <LegPart art={SHIN} faint elementRef={shin} /> : null}
            <LegPart
              art={THIGH}
              faint={!hip}
              transform={hip ? undefined : FIXED_THIGH_TRANSFORM}
              elementRef={hip ? thigh : undefined}
            />
            {hip ? null : <LegPart art={SHIN} elementRef={shin} />}
            <div className="puppet-thread" ref={thread} style={{ height: THREAD_BOX }} />
          </>
        ) : (
          <LegPart art={hip ? THIGH : SHIN} transform={hip ? still.thigh : still.shin} />
        )}
        <div className="puppet-hand" ref={hand} data-pose="idle">
          <Pose pose="idle" />
          <Pose pose="pull" />
        </div>
      </span>
    </span>
  );
}

/** 札の上の、部位の名前の帯。4人で遊ぶときのスマホの上の帯（JointBand）と同じに、部位の色で塗る */
export function SoloPuppetName({ joint, letter }: { joint: Joint; letter: string | undefined }) {
  return (
    <span className="solo-key-name">
      {JOINT_DISPLAY[joint].name}
      {letter && <kbd>{letter}</kbd>}
    </span>
  );
}
