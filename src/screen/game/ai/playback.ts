import { STEP_S } from "../body.ts";
import type { JointInputs } from "../types.ts";
import { quantize, toJointInputs } from "./observe.ts";
import type { InputRecord } from "./record.ts";

/** 物理の刻みごとに、記録の何番目の入力を渡すか。replay と同じ順で秒を足し引きする */
export function inputIndexByStep(inputCount: number, hz: number, stepS = STEP_S): Uint16Array {
  const indices: number[] = [];
  let pending = 0;
  for (let index = 0; index < inputCount; index++) {
    pending += 1 / hz;
    while (pending >= stepS) {
      indices.push(index);
      pending -= stepS;
    }
  }
  return Uint16Array.from(indices);
}

/** 物理の刻みごとに引ける記録の入力 */
export class RecordPlayback {
  readonly steps: number;
  private readonly indices: Uint16Array;
  private readonly inputs: JointInputs[];

  constructor(record: InputRecord, stepS = STEP_S) {
    this.indices = inputIndexByStep(record.inputs.length, record.hz, stepS);
    this.steps = this.indices.length;
    this.inputs = record.inputs.map((values) => toJointInputs(values.map(quantize)));
  }

  /** 最初の刻みは 0。記録の外は undefined */
  inputsAt(step: number): JointInputs | undefined {
    return this.inputs[this.indices[step]];
  }
}

/** 描画の間隔をため、Sim に記録の入力を1刻みずつ渡す */
export class PlaybackClock {
  private pending = 0;
  private step = 0;
  /** 刻みの入力を書く前の inputs。Sim が進まなかったら戻す */
  private readonly before = {} as JointInputs;
  private readonly playback: RecordPlayback;
  private readonly stepS: number;

  constructor(playback: RecordPlayback, stepS = STEP_S) {
    this.playback = playback;
    this.stepS = stepS;
  }

  get exhausted(): boolean {
    return this.step >= this.playback.steps;
  }

  advance(
    sim: { advance(inputs: JointInputs, dtSec: number): number },
    inputs: JointInputs,
    dtSec: number,
  ): number {
    let steps = 0;
    this.pending += dtSec;
    while (this.pending >= this.stepS) {
      const next = this.playback.inputsAt(this.step);
      Object.assign(this.before, inputs);
      // 記録が尽きたら、最後の入力のまま進める
      if (next) Object.assign(inputs, next);
      // Sim に1刻みの時間だけ渡すので、Sim に余りは残らない
      if (sim.advance(inputs, this.stepS) === 0) {
        // 進まなかった（カウントダウン中・終わったあと）刻みの入力は、手と札に見せない
        Object.assign(inputs, this.before);
        this.pending = 0;
        break;
      }
      this.pending -= this.stepS;
      this.step++;
      steps++;
    }
    return steps;
  }
}
