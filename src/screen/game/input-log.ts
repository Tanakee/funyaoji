import { SOLO_INPUT_HZ, SOLO_INPUT_MAX_STEPS, type SoloInputLog } from "../../shared/api.ts";
import { JOINTS } from "../../shared/messages.ts";
import type { JointInputs } from "./types.ts";

export class InputLogRecorder {
  private step = 0;
  private readonly steps: SoloInputLog["steps"] = [];
  private overflow = false;

  record(advanced: number, { rightHip, leftHip, rightKnee, leftKnee }: JointInputs): void {
    if (advanced === 0 || this.overflow) return;
    const last = this.steps.at(-1);
    if (
      !last ||
      last[1] !== rightHip ||
      last[2] !== leftHip ||
      last[3] !== rightKnee ||
      last[4] !== leftKnee
    ) {
      if (this.steps.length === SOLO_INPUT_MAX_STEPS) {
        this.overflow = true;
        return;
      }
      this.steps.push([this.step, rightHip, leftHip, rightKnee, leftKnee]);
    }
    this.step += advanced;
  }

  log(): SoloInputLog | undefined {
    if (this.overflow || this.steps.length === 0) return undefined;
    return { hz: SOLO_INPUT_HZ, joints: [...JOINTS], steps: this.steps.slice() };
  }
}
