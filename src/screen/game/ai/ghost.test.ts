import { beforeAll, expect, test, vi } from "vite-plus/test";
import { NEUTRAL_INPUTS, STEP_S, type PartName, type Pose } from "../body.ts";
import { SIM_MODES, modeSimOptions } from "../modes.ts";
import { Sim, initPhysics } from "../sim.ts";
import { buildGhostTrack, ghostTracks } from "./ghost.ts";
import { PlaybackClock, RecordPlayback } from "./playback.ts";
import { theoryRecord } from "./theory-records.ts";

beforeAll(initPhysics);

for (const mode of SIM_MODES) {
  test(`${mode}：影の走りは、見本の再生と同じ刻みで同じ姿勢になり、記録のタイムでゴールする`, () => {
    const theory = theoryRecord(mode)!;
    const options = modeSimOptions(mode);
    const track = buildGhostTrack(theory, options);
    expect(track.goalTimeMs).toBe(theory.timeMs);
    expect(track.goalStep).toBe(track.lastStep);
    expect(track.goalStep! * STEP_S * 1000).toBeCloseTo(theory.timeMs, 0);

    const sim = new Sim(options);
    const clock = new PlaybackClock(new RecordPlayback(theory));
    const inputs = { ...NEUTRAL_INPUTS };
    const pose = {} as Record<PartName, Pose>;
    try {
      sim.start();
      let step = 0;
      // 見本の再生の、刻みごとの胴の位置と比べる（Float32 に入れるので、近さで見る）
      while (sim.state().status === "running") {
        step += clock.advance(sim, inputs, STEP_S);
        const torso = sim.state().poses.torso;
        track.poseAt(step, pose);
        expect(pose.torso.x).toBeCloseTo(torso.x, 4);
        expect(pose.torso.y).toBeCloseTo(torso.y, 4);
        expect(pose.torso.rot).toBeCloseTo(torso.rot, 4);
      }
      expect(step).toBe(track.goalStep);
    } finally {
      sim.free();
    }
  });
}

test("刻みが列の外なら、最初か最後の姿勢を返す", () => {
  const track = buildGhostTrack(theoryRecord("normal")!, modeSimOptions("normal"));
  const first = track.poseAt(0, {} as Record<PartName, Pose>);
  expect(track.poseAt(-5, {} as Record<PartName, Pose>)).toEqual(first);
  const last = track.poseAt(track.lastStep, {} as Record<PartName, Pose>);
  expect(track.poseAt(track.lastStep + 100, {} as Record<PartName, Pose>)).toEqual(last);
  expect(track.distanceAt(track.lastStep + 100)).toBeGreaterThanOrEqual(10);
});

test("影の走りはモードごとに1回だけ作り、記録の無いモード（障害物・駅）では作らない", () => {
  const records = vi.fn(theoryRecord);
  const track = ghostTracks(records);
  const normal = track("normal");
  expect(normal?.goalTimeMs).toBe(theoryRecord("normal")!.timeMs);
  expect(track("normal")).toBe(normal);
  expect(track("hard")?.goalTimeMs).toBe(theoryRecord("hard")!.timeMs);
  expect(track("obstacle")).toBeUndefined();
  expect(track("station")).toBeUndefined();
});
