import { describe, expect, it } from "vite-plus/test";
import { Moments, parseSfxStyle, parseSlowmoStyle, sfxScale } from "./moments.ts";
import { GOAL_M, SIT_MS } from "./sim.ts";

describe("ゴール直前のスロー", () => {
  it("前に進んでいて、ゴールまでの物理の時間が窓より短ければ入る", () => {
    const moments = new Moments();
    expect(moments.rate(0, { x: GOAL_M - 0.001, vx: 0.05 })).toBe(1);
    expect(moments.rate(1, { x: GOAL_M - 0.001, vx: -2 })).toBe(1);
    expect(moments.rate(2, { x: GOAL_M - 0.16, vx: 1 })).toBe(1);
    expect(moments.rate(3, { x: GOAL_M - 0.14, vx: 1 })).toBe(0.35);
  });

  it("案 b は狭い窓でさらに遅くなり、off ではスローに入らない", () => {
    const moments = new Moments("b");
    expect(moments.rate(0, { x: GOAL_M - 0.1, vx: 1 })).toBe(1);
    const near = { x: GOAL_M - 0.07, vx: 1 };
    expect(moments.rate(1, near)).toBe(0.2);
    expect(new Moments("off").rate(1, near)).toBe(1);
  });

  it("止まりかけても800msまでは続け、一度抜けたら入り直さない", () => {
    const moments = new Moments();
    const near = { x: GOAL_M - 0.05, vx: 1 };
    expect(moments.rate(100, near)).toBe(0.35);
    expect(moments.rate(899, { ...near, vx: 0 })).toBe(0.35);
    expect(moments.rate(900, near)).toBe(1);
    expect(moments.rate(901, near)).toBe(1);
  });

  it.each(["goal", "fell", "sat"] as const)("%s でスローを終える", (outcome) => {
    const moments = new Moments();
    const near = { x: GOAL_M - 0.05, vx: 1 };
    expect(moments.rate(0, near)).toBe(0.35);
    moments.finish(outcome, 100);
    expect(moments.rate(100, near)).toBe(1);
  });
});

describe("カメラの寄り", () => {
  it("スローから350msで寄り、結果に移るまで保って400msで戻す", () => {
    const moments = new Moments();
    moments.rate(100, { x: GOAL_M - 0.05, vx: 1 });
    const zoom = (nowMs: number) => moments.frame(nowMs, 0, 0, true).zoom;
    expect(zoom(100)).toBe(1);
    expect(zoom(275)).toBeCloseTo(1.1575);
    moments.finish("goal", 400);
    expect(zoom(450)).toBe(1.18);
    expect(zoom(2400)).toBe(1.18);
    moments.showResult(2400);
    expect(zoom(2400)).toBe(1.18);
    expect(zoom(2600)).toBeCloseTo(1.0225);
    expect(zoom(2800)).toBe(1);
  });

  it("ゴールせずにスローが切れたら、寄りを戻し、あとでゴールしたら寄り直す", () => {
    const moments = new Moments();
    const near = { x: GOAL_M - 0.05, vx: 1 };
    const zoom = (nowMs: number) => moments.frame(nowMs, 0, 0, true).zoom;
    moments.rate(0, near);
    expect(zoom(500)).toBe(1.18);
    expect(moments.rate(800, { ...near, vx: -0.2 })).toBe(1);
    expect(zoom(1000)).toBeCloseTo(1.0225);
    expect(zoom(20000)).toBe(1);
    moments.finish("goal", 30000);
    expect(zoom(30400)).toBe(1.18);
  });

  it("スローが off のときはゴールから寄る", () => {
    const moments = new Moments("off");
    expect(moments.frame(0, 0, 0, true).zoom).toBe(1);
    moments.finish("goal", 100);
    expect(moments.frame(450, 0, 0, false).zoom).toBe(1.18);
  });
});

describe("転倒と座り込みの演出", () => {
  it("120ms止め、擬音と横揺れ、500msの台詞、900msの結果と進む", () => {
    const moments = new Moments();
    moments.finish("sat", 1000);
    const at = (elapsed: number) => moments.frame(1000 + elapsed, 0, 0, false);
    expect(at(0)).toMatchObject({ hitstop: true, nowMs: 1000, moment: "hitstop" });
    expect(at(119)).toMatchObject({ hitstop: true, nowMs: 1000 });
    expect(at(120)).toMatchObject({
      hitstop: false,
      nowMs: 1000,
      moment: "sfx",
      impact: { outcome: "sat", sfxMs: 0, shakePx: 8, speech: false, end: false },
    });
    expect(at(370).impact?.shakePx).toBe(0);
    expect(at(499).impact?.speech).toBe(false);
    expect(at(500).impact?.speech).toBe(true);
    expect(at(899).impact?.end).toBe(false);
    expect(at(900).impact?.end).toBe(true);
    expect(sfxScale(0)).toBeCloseTo(1.6);
    expect(sfxScale(100)).toBeLessThan(1);
    expect(sfxScale(140)).toBe(1);
  });

  it("結果を待っている途中で止めると演出を消す", () => {
    const moments = new Moments();
    moments.finish("fell", 1000);
    moments.cancelImpact(1300);
    expect(moments.frame(1900, 0, 0, false).impact).toBeUndefined();
  });
});

it("座り込みの予告は120msで出て、座り込みまでの割合を表示し、150msで消える", () => {
  const moments = new Moments();
  expect(moments.frame(60, 0.06, SIT_MS / 4, true).warning).toMatchObject({
    alpha: 0.5,
    remaining: 0.75,
  });
  expect(moments.frame(120, 0.06, SIT_MS / 2, true).warning).toMatchObject({
    alpha: 1,
    remaining: 0.5,
  });
  expect(moments.frame(195, 0.075, 0, true).warning.alpha).toBe(0.5);
  expect(moments.frame(270, 0.075, 0, true).warning.alpha).toBe(0);
  expect(moments.frame(390, 0.12, SIT_MS, true).warning.remaining).toBe(0);
  expect(moments.frame(400, 0.01, SIT_MS, false).warning.alpha).toBe(0);
});

it("スローと擬音はそれぞれ指定した案だけを読む", () => {
  for (const value of ["a", "b"]) {
    expect(parseSlowmoStyle(value)).toBe(value);
    expect(parseSfxStyle(value)).toBe(value);
  }
  expect(parseSlowmoStyle("off")).toBe("off");
  expect(parseSfxStyle("c")).toBe("c");
  for (const value of [null, "", "A"]) {
    expect(parseSlowmoStyle(value)).toBeUndefined();
    expect(parseSfxStyle(value)).toBeUndefined();
  }
  expect(parseSlowmoStyle("c")).toBeUndefined();
  expect(parseSfxStyle("off")).toBeUndefined();
});
