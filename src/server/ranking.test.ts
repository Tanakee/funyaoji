import { describe, expect, inject, test } from "vite-plus/test";
import * as v from "valibot";
import {
  RANKING_MAX_TIME_MS,
  RANKING_PERIODS,
  type RankingPeriod,
  type CreateRoomResponse,
  type RankingsResponse,
} from "../shared/api.ts";
import {
  JOINTS,
  RankingSavedMessage,
  type InputMethod,
  type Mode,
  type ScreenToServerMessage,
} from "../shared/messages.ts";
import { Client, fillRoom } from "./test-client.ts";

const serverUrl = inject("serverUrl");

async function createRoom(clientIds: string[] = [], phoneCount = 4) {
  const response = await fetch(new URL("/api/rooms", serverUrl), {
    method: "POST",
    headers: { "cf-connecting-ip": crypto.randomUUID() },
  });
  expect(response.status).toBe(200);
  const room = (await response.json()) as CreateRoomResponse;
  return { ...room, ...(await fillRoom(room.roomCode, room.screenToken, clientIds, phoneCount)) };
}

function send(screen: Client, message: ScreenToServerMessage): Promise<void> {
  return screen.send(JSON.stringify(message));
}

function start(screen: Client, mode: Mode = "normal", input: InputMethod = "tilt") {
  return send(screen, {
    type: "phase",
    phase: "playing",
    mode,
    input,
    countdown: {
      kind: "count",
      durationMs: 3000,
      remainingMs: 0,
      delayMs: { rightHip: 0, leftHip: 0, rightKnee: 0, leftKnee: 0 },
    },
  });
}

/**
 * ルームは、タイムと FINISH の2秒を足した時間より1秒を超えて早く届いたゴールを断る。
 * 短いタイム（数ミリ秒）を送るテストは、GO! からこれだけ待ってから送る
 */
const WAIT_FOR_GOAL_MS = 1_100;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const PlayingPhase = v.object({ type: v.literal("phase"), phase: v.literal("playing") });

/** phone に、ルームが中継した playing が届くまで待つ。届いたなら、ルームは GO! の時刻を決め終えている */
async function waitForPlaying(phone: Client): Promise<void> {
  let received: unknown;
  do {
    received = await phone.next();
  } while (!v.is(PlayingPhase, received));
}

/**
 * カウントダウン0秒で始め、ルームの GO! から WAIT_FOR_GOAL_MS たつまで待つ。
 * 送った直後から数えると、ルームが playing を遅れて受け取ったとき（CI の初回など）に、待つ時間が足りなくなる
 */
async function startAndWait(
  screen: Client,
  phone: Client,
  mode: Mode = "normal",
  input: InputMethod = "tilt",
): Promise<void> {
  await start(screen, mode, input);
  await waitForPlaying(phone);
  await sleep(WAIT_FOR_GOAL_MS);
}

function goal(screen: Client, timeMs: number) {
  return send(screen, {
    type: "phase",
    phase: "result",
    result: { outcome: "goal", distanceM: 10, timeMs },
  });
}

async function save(
  { screen, phones }: { screen: Client; phones: Client[] },
  mode: Mode,
  input: InputMethod,
  teamName: string,
  timeMs: number,
) {
  await send(screen, { type: "team-name", name: teamName });
  await startAndWait(screen, phones.at(-1)!, mode, input);
  await goal(screen, timeMs);
  const reply = await screen.next();
  // 断られたときに理由が分かるように、返事をそのまま出す
  expect(reply, JSON.stringify(reply)).toMatchObject({ type: "ranking-saved" });
  return v.parse(RankingSavedMessage, reply);
}

async function top(
  mode: Mode = "normal",
  input: InputMethod = "tilt",
  period?: RankingPeriod,
): Promise<RankingsResponse> {
  const query = new URLSearchParams({ mode, input });
  if (period) query.set("period", period);
  const response = await fetch(new URL(`/api/rankings?${query}`, serverUrl), {
    headers: { "cf-connecting-ip": crypto.randomUUID() },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as RankingsResponse;
}

describe("ルーム経由のランキング保存と GET /api/rankings", () => {
  test("保存したタイムは速い順に、同じタイムは先着順に返す。チーム名は正規化し、タイムは丸める", async () => {
    const room = await createRoom();
    const tag = crypto.randomUUID().slice(0, 4);
    await save(room, "normal", "tilt", `${tag}c`, 3);
    await save(room, "normal", "tilt", `${tag}a`, 1);
    await save(room, "normal", "tilt", `${tag}b`, 2);
    const saved = await save(room, "normal", "tilt", `　${tag}ＺＺ `, 2.4);
    expect((await top()).period).toBe("all");
    for (const period of RANKING_PERIODS) {
      const response = await top("normal", "tilt", period);
      expect(response.period).toBe(period);
      const mine = response.rankings.filter((entry) => entry.teamName.startsWith(tag));
      expect(mine.map((entry) => entry.teamName)).toEqual([
        `${tag}a`,
        `${tag}b`,
        `${tag}ZZ`,
        `${tag}c`,
      ]);
      expect(saved.boards[period].entry).toEqual(mine[2]);
      expect(saved.boards[period].around).toContainEqual(mine[2]);
    }
    // 1回の保存ごとに WAIT_FOR_GOAL_MS 待つ
  }, 20_000);

  test.each([
    ["normal", "tilt", "normal", "camera"],
    ["normal", "tilt", "hard", "tilt"],
    ["obstacle", "tilt", "station", "tilt"],
  ] as const)(
    "モードと操作方法の組 %s/%s と %s/%s は分ける",
    async (mode, input, otherMode, otherInput) => {
      const room = await createRoom();
      const tag = crypto.randomUUID().slice(0, 4);
      await save(room, mode, input, `${tag}a`, 1);
      const saved = await save(room, otherMode, otherInput, `${tag}b`, 2);
      expect(saved.boards.all.rankings.some((e) => e.teamName === `${tag}a`)).toBe(false);
      for (const [m, i, name] of [
        [mode, input, `${tag}a`],
        [otherMode, otherInput, `${tag}b`],
      ] as const) {
        const response = await top(m, i);
        expect(response).toMatchObject({ mode: m, input: i });
        expect(
          response.rankings.filter((e) => e.teamName.startsWith(tag)).map((e) => e.teamName),
        ).toEqual([name]);
      }
    },
  );

  test("POST /api/rankings は404を返し、送った記録は載らない", async () => {
    const teamName = crypto.randomUUID().slice(0, 8);
    const response = await fetch(new URL("/api/rankings", serverUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "normal", input: "tilt", teamName, timeMs: 1 }),
    });
    expect(response.status).toBe(404);
    expect((await top()).rankings.some((e) => e.teamName === teamName)).toBe(false);
  });

  test.each([
    { reason: "not-playing", count: 4, playing: false, timeMs: 1 },
    { reason: "phones-missing", count: 3, playing: true, timeMs: 1 },
    { reason: "time-mismatch", count: 4, playing: true, timeMs: 5000 },
    { reason: "invalid-time", count: 4, playing: true, timeMs: 0 },
    { reason: "invalid-time", count: 4, playing: true, timeMs: RANKING_MAX_TIME_MS + 1 },
  ])("$reason の記録を断り、ランキングに載せない", async ({ reason, count, playing, timeMs }) => {
    const { screen } = await createRoom([], count);
    const teamName = crypto.randomUUID().slice(0, 8);
    await send(screen, { type: "team-name", name: teamName });
    if (playing) await start(screen);
    await goal(screen, timeMs);
    expect(await screen.next()).toEqual({ type: "ranking-rejected", timeMs, reason });
    expect((await top()).rankings.some((e) => e.teamName === teamName)).toBe(false);
  });

  test("同じプレイの result が続けて届いても、ゴールを1回だけ保存する", async () => {
    const { screen, phones } = await createRoom();
    const teamName = crypto.randomUUID().slice(0, 8);
    await send(screen, { type: "team-name", name: teamName });
    await startAndWait(screen, phones[0]!, "hard", "camera");
    await goal(screen, 1);
    await goal(screen, 1);
    const replies = [await screen.next(), await screen.next()];
    expect(replies).toContainEqual({ type: "ranking-rejected", timeMs: 1, reason: "duplicate" });
    expect(replies).toContainEqual(expect.objectContaining({ type: "ranking-saved" }));
    expect(
      (await top("hard", "camera")).rankings.filter((e) => e.teamName === teamName),
    ).toHaveLength(1);
  });

  test("プレイの途中で切れたスマホが、予約のあいだにつなぎ直しても保存できる", async () => {
    const { roomCode, screen, phones } = await createRoom(["returning"]);
    const teamName = crypto.randomUUID().slice(0, 8);
    await send(screen, { type: "team-name", name: teamName });
    await start(screen, "hard", "camera");
    // ルームが playing を受け取ってから切る（別の接続のメッセージは、届く順が決まらない）
    await waitForPlaying(phones[1]!);
    await phones[0]!.close();
    expect(await screen.next()).toMatchObject({ type: "room", joints: JOINTS.slice(1) });
    const returned = new Client(roomCode, "phone", "returning");
    expect(await returned.next()).toEqual({ type: "joined", joint: "rightHip" });
    expect(await screen.next()).toMatchObject({ type: "room", joints: JOINTS });
    await sleep(WAIT_FOR_GOAL_MS);
    await goal(screen, 1);
    expect(await screen.next()).toMatchObject({
      type: "ranking-saved",
      boards: { all: { entry: { teamName } } },
    });
  });

  test("カウントダウンのときに予約だけの関節があれば、保存しない", async () => {
    // 予約だけの関節は、デバッグのキーボードで動かせるため
    const { screen, phones } = await createRoom(["returning"]);
    await phones[0]!.close();
    expect(await screen.next()).toMatchObject({ type: "room", joints: JOINTS.slice(1) });
    await send(screen, { type: "team-name", name: crypto.randomUUID().slice(0, 8) });
    await startAndWait(screen, phones[1]!);
    await goal(screen, 1);
    expect(await screen.next()).toEqual({
      type: "ranking-rejected",
      timeMs: 1,
      reason: "phones-missing",
    });
  });

  test("返事を受け取る前にスクリーンがつなぎ直しても、結果のあいだは返事を送り直す", async () => {
    const { roomCode, screenToken, screen, phones } = await createRoom();
    const teamName = crypto.randomUUID().slice(0, 8);
    await send(screen, { type: "team-name", name: teamName });
    await startAndWait(screen, phones[0]!);
    await goal(screen, 1);
    expect(await screen.next()).toMatchObject({ type: "ranking-saved", timeMs: 1 });
    const reconnected = Client.screen(roomCode, screenToken);
    expect(await reconnected.next()).toMatchObject({ type: "room", joints: JOINTS });
    expect(await reconnected.next()).toMatchObject({ type: "phase", phase: "result" });
    expect(await reconnected.next()).toMatchObject({
      type: "ranking-saved",
      timeMs: 1,
      boards: { all: { entry: { teamName } } },
    });
  });

  test("GET は形や範囲の正しくないクエリを400で断る", async () => {
    for (const query of [
      "",
      "?mode=normal",
      "?mode=normal&input=mouse",
      "?mode=10m&input=tilt",
      "?mode=50m&input=tilt",
      "?input=tilt",
    ]) {
      const response = await fetch(new URL(`/api/rankings${query}`, serverUrl));
      expect(response.status, query).toBe(400);
    }
  });

  test("同じ IP から続けて読み込むと、429（too-many-requests）で断る", async () => {
    const headers = { "cf-connecting-ip": crypto.randomUUID() };
    const url = new URL("/api/rankings?mode=normal&input=tilt", serverUrl);
    const limit = 20; // cloudflare.config.ts の GET_RATE_LIMIT とそろえる
    let response: Response | undefined;
    // ローカルでは時計の区切りで数え直すので、上限の2倍より1回多く試す
    for (let i = 0; i < limit * 2 + 1; i++) {
      response = await fetch(url, { headers });
      if (response.status === 429) break;
      expect(response.status).toBe(200);
      await response.text();
    }
    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("10");
    expect(await response?.json()).toEqual({ reason: "too-many-requests" });

    // 上限に達していても、mode や input が正しくなければ 400 を返す
    for (const query of ["?mode=10m&input=tilt", "?mode=normal&input=mouse"]) {
      const invalid = await fetch(new URL(query, url), { headers });
      expect(invalid.status, query).toBe(400);
    }
    // ルームの確認は、同じ IP でも別に数える
    const room = await fetch(new URL("/api/rooms/ZZZZ", serverUrl), { headers });
    expect(room.status).not.toBe(429);
  });
});
