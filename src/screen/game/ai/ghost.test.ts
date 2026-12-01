import { beforeAll, expect, test } from "vite-plus/test";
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
  const tracks = ghostTracks(theoryRecord);
  const normal = tracks.track("normal");
  expect(normal?.goalTimeMs).toBe(theoryRecord("normal")!.timeMs);
  expect(tracks.track("normal")).toBe(normal);
  expect(tracks.track("hard")?.goalTimeMs).toBe(theoryRecord("hard")!.timeMs);
  expect(tracks.track("obstacle")).toBeUndefined();
  expect(tracks.track("station")).toBeUndefined();
  expect(tracks.prepare("obstacle", 0)).toBe(true);
});

test("少しずつ作った影の走りは、一度に作ったものと同じになる", () => {
  let clock = 0;
  // 呼ぶたびに時計を進め、1回の prepare で少しだけ進むようにする
  const tracks = ghostTracks(theoryRecord, () => clock++);
  let calls = 0;
  while (!tracks.prepare("hard", 3)) calls++;
  expect(calls).toBeGreaterThan(10);
  const whole = buildGhostTrack(theoryRecord("hard")!, modeSimOptions("hard"));
  const prepared = tracks.track("hard")!;
  expect(prepared.lastStep).toBe(whole.lastStep);
  expect(prepared.goalTimeMs).toBe(whole.goalTimeMs);
  const a = {} as Record<PartName, Pose>;
  const b = {} as Record<PartName, Pose>;
  for (const step of [0, 100, prepared.lastStep]) {
    expect(prepared.poseAt(step, a)).toEqual(whole.poseAt(step, b));
  }
});
