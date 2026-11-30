import { beforeAll, expect, test } from "vite-plus/test";
import { NEUTRAL_INPUTS } from "../body.ts";
import { SIM_MODES, modeSimOptions } from "../modes.ts";
import { Sim, initPhysics } from "../sim.ts";
import { PlaybackClock, RecordPlayback } from "./playback.ts";
import { replay } from "./record.ts";
import { theoryRecord } from "./theory-records.ts";

beforeAll(initPhysics);

// docs/ml.md の「再生の一致を守る」。物理（sim.ts・body.ts・Rapier）を変えて、ここが落ちたら、
// 学習をやり直して記録を作り直す（ml/README.md）。すぐにできないときだけ、理由を書いてこのテストを飛ばす。
// モードの一覧（modes.ts）を回る。記録の無いモード（一覧に足したばかり）も、飛ばさずに落とす。
// 記録が入るまで、一覧にモードを足した PR を main に入れないため。
// 名前は「<モード>：」で始める（CI が -t でモードを選ぶ）
for (const mode of SIM_MODES) {
  test(`${mode}：理論値の記録を再生すると、記録したタイムでゴールする`, () => {
    const theory = theoryRecord(mode);
    expect(
      theory,
      `モード ${mode} の理論値の記録（src/screen/game/ai/theory/${mode}.json）が無い。` +
        "PR では、ワークフロー「理論値の記録の作り直し」が記録を作り、ブランチ chore/retrain-<PR の番号> から PR を出す。" +
        "その PR を、この PR のブランチにマージする（docs/ml.md の「物理の変更から記録の差し替えまでを自動にする」）",
    ).toBeDefined();
    const end = replay(theory!, modeSimOptions(mode));
    expect(end.result).toMatchObject({ outcome: "goal", timeMs: theory!.timeMs });
  });

  test.each([30, 60, 144, "変動"] as const)(
    `${mode}：描画の間隔（%s）によらず記録どおりにゴールする`,
    (fps) => {
      const theory = theoryRecord(mode)!;
      const options = modeSimOptions(mode);
      const expected = replay(theory, options);
      const sim = new Sim(options);
      const clock = new PlaybackClock(new RecordPlayback(theory));
      const inputs = { ...NEUTRAL_INPUTS };
      let seed = 173;
      try {
        sim.start();
        let state = sim.state();
        for (let frame = 0; frame < 3_000 && state.status === "running"; frame++) {
          seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
          const dt = fps === "変動" ? 1 / 144 + (seed / 2 ** 32) * (1 / 30 - 1 / 144) : 1 / fps;
          const interval = fps === "変動" && frame % 31 === 0 ? 0.1 : dt;
          const rate = fps === "変動" && frame % 13 < 4 ? 0.35 : 1;
          clock.advance(sim, inputs, interval * rate);
          state = sim.state();
        }
        expect(state.result).toMatchObject({ outcome: "goal", timeMs: theory.timeMs });
        expect(state.poses.torso).toEqual(expected.poses.torso);
      } finally {
        sim.free();
      }
    },
  );
}

test("理論値の記録は、どれもモードの一覧にあるモードのもの", () => {
  const names = Object.keys(import.meta.glob("./theory/*.json")).map((path) =>
    path.replace(/^\.\/theory\/|\.json$/g, ""),
  );
  for (const name of names) expect(SIM_MODES as string[]).toContain(name);
});
