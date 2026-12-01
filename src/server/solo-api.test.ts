import { describe, expect, inject, test } from "vite-plus/test";
import {
  RANKING_MAX_TIME_MS,
  RANKING_PERIODS,
  SoloRankingsResponse,
  SoloSavedResponse,
  StartSoloPlayResponse,
} from "../shared/api.ts";
import { JOINTS } from "../shared/messages.ts";
import * as v from "valibot";

const serverUrl = inject("serverUrl");
const inputs = {
  hz: 240,
  joints: JOINTS,
  steps: [
    [0, 0, 0, 0, 0],
    [10, 0.123456789, 0, 0, 1],
  ],
};
// ノーマルの AI の記録（6,804ms）の半分（3,402ms）以上で、サーバーの経過時間との差が 2秒以内になるタイム
const finish = { name: "　走者Ａ ", timeMs: 3_500, inputs };
const WAIT_MS = 1_600;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function request(path: string, body?: unknown) {
  return fetch(new URL(path, serverUrl), {
    method: body === undefined ? "GET" : "POST",
    headers: { "cf-connecting-ip": crypto.randomUUID(), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function start(): Promise<string> {
  const response = await request("/api/solo/plays", { mode: "normal" });
  expect(response.status).toBe(200);
  const { playId } = v.parse(StartSoloPlayResponse, await response.json());
  return `/api/solo/plays/${playId}`;
}

describe("/api/solo", () => {
  test("タイムを1回だけ保存し、モードの上位と自分の順位を返す", async () => {
    const path = await start();
    await sleep(WAIT_MS);
    const response = await request(path, finish);
    expect(response.status).toBe(200);
    const { entry, boards } = v.parse(SoloSavedResponse, await response.json());
    expect(entry).toMatchObject({ rank: 1, teamName: "走者A", timeMs: 3_500 });

    const repeated = await request(path, finish);
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toEqual({ reason: "unknown-play" });
    const normal = await request(`/api/solo/rankings?mode=normal&entry=${entry.id}`);
    expect(normal.status).toBe(200);
    expect(v.parse(SoloRankingsResponse, await normal.json())).toEqual({
      mode: "normal",
      ...boards.all,
      period: "all",
      entry,
    });

    for (const period of RANKING_PERIODS) {
      const response = await request(
        `/api/solo/rankings?mode=normal&period=${period}&entry=${entry.id}`,
      );
      expect(response.status).toBe(200);
      expect(boards[period].rankings[0]).toMatchObject({
        rank: 1,
        teamName: "走者A",
        timeMs: 3500,
      });
      expect(v.parse(SoloRankingsResponse, await response.json())).toEqual({
        ...boards[period],
        period,
        mode: "normal",
        entry,
      });
    }

    for (const query of ["mode=hard&entry=" + entry.id, "mode=normal&entry=-1"]) {
      const other = await request(`/api/solo/rankings?${query}`);
      expect(other.status).toBe(200);
      expect(v.parse(SoloRankingsResponse, await other.json()).entry).toBeUndefined();
    }
  });

  test.each([
    [{ timeMs: 1 }, "too-fast"],
    [{ timeMs: 3_401 }, "too-fast"],
    [{ timeMs: 5_000 }, "time-mismatch"],
    [{ inputs: { ...inputs, steps: [[1, 0, 0, 0, 0]] } }, "invalid-inputs"],
  ])("断ったプレイの ID も使い直せない（%j）", async (patch, reason) => {
    const path = await start();
    // invalid-inputs は、時間の辻褄が合ったあとで断られる
    if (reason === "invalid-inputs") await sleep(WAIT_MS);
    const rejected = await request(path, { ...finish, ...patch });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({ reason });
    const repeated = await request(path, finish);
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toEqual({ reason: "unknown-play" });
  });

  test("AI の記録の半分ちょうどのタイムは載せ、ID を取ってすぐ送った 1ms は断る", async () => {
    const path = await start();
    await sleep(WAIT_MS);
    const response = await request(path, { ...finish, timeMs: 3_402 });
    expect(response.status).toBe(200);
    expect(v.parse(SoloSavedResponse, await response.json()).entry.timeMs).toBe(3_402);
    const rejected = await request(await start(), { ...finish, timeMs: 1 });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({ reason: "too-fast" });
  });

  test.each([
    [{ name: "" }, "チーム名を入れてください"],
    [{ name: "あ".repeat(11) }, "チーム名は10文字までです"],
    [{ timeMs: 0 }, undefined],
    [{ timeMs: RANKING_MAX_TIME_MS + 1 }, undefined],
    [{ inputs: { ...inputs, joints: JOINTS.toReversed() } }, undefined],
    [{ inputs: { ...inputs, steps: [[0, 2, 0, 0, 0]] } }, undefined],
  ])("形が合わない本文を断る（%j）", async (patch, message) => {
    const response = await request(await start(), { ...finish, ...patch });
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).not.toBe("");
    if (message !== undefined) expect(text).toBe(message);
  });

  test("モードと ID の形を検査する", async () => {
    expect((await request("/api/solo/plays", { mode: "10m" })).status).toBe(400);
    expect((await request("/api/solo/rankings?mode=10m")).status).toBe(400);
    expect((await request("/api/solo/plays/invalid", finish)).status).toBe(404);
  });

  test("署名の合わないプレイの ID は 404 で断る（時刻・モード・乱数を書き換えたもの）", async () => {
    const path = await start();
    const [mode, startedAt, nonce, signature] = path.split("/").at(-1)!.split(".");
    const forged = [
      [mode, Number(startedAt) - 60_000, nonce, signature],
      ["hard", startedAt, nonce, signature],
      [mode, startedAt, "0".repeat(32), signature],
      [mode, startedAt, nonce, "0".repeat(64)],
    ];
    for (const parts of forged) {
      const response = await request(`/api/solo/plays/${parts.join(".")}`, finish);
      expect(response.status, parts.join(".")).toBe(404);
    }
  });

  test("1,000,000 バイトを超える本文は Content-Length の有無に関わらず断る", async () => {
    const path = `/api/solo/plays/${crypto.randomUUID()}`;
    const text = " ".repeat(1_000_001);
    expect((await request(path, text)).status).toBe(413);
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const response = await fetch(new URL(path, serverUrl), {
      method: "POST",
      headers: { "cf-connecting-ip": crypto.randomUUID(), "Content-Type": "application/json" },
      body,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect(response.status).toBe(413);
  });
});
