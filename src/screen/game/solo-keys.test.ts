import { beforeAll, expect, test } from "vite-plus/test";
import { JOINTS, type Joint } from "../../shared/messages.ts";
import { NEUTRAL_INPUTS } from "./body.ts";
import { demoGait } from "./demo.ts";
import { KEYBOARD_KEYS, moveInputs } from "./keyboard.ts";
import { Sim, initPhysics } from "./sim.ts";

beforeAll(initPhysics);

// 11/29 の物理では 17.071 秒で完走した
test("見本の値をキーの押し離しに置き換えると、通常の10m走を60秒以内に完走する", () => {
  const frame = 1 / 60;
  const inputs = { ...NEUTRAL_INPUTS };
  const driving = new Set<Joint>();
  const sim = new Sim();
  try {
    sim.start();
    for (let i = 0; i < 60 / frame && sim.state().status === "running"; i++) {
      const demo = demoGait(i * frame);
      // 見本の値がももは 0.20、ひざは 0.05 を超える間だけ押す
      const held = new Set(
        JOINTS.filter((joint) => demo[joint] > (joint.endsWith("Hip") ? 0.2 : 0.05)).map(
          (joint) => KEYBOARD_KEYS[joint].code,
        ),
      );
      moveInputs(inputs, held, frame, driving);
      sim.advance(inputs, frame);
    }
    expect(sim.state().result?.outcome).toBe("goal");
  } finally {
    sim.free();
  }
});
