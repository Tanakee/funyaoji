import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  HEARTBEAT,
  HEARTBEAT_INTERVAL_MS,
  ServerToPhoneMessage,
  ServerToScreenMessage,
  type PhoneToServerMessage,
} from "../shared/messages.ts";
import { connect, LIVENESS_TIMEOUT_MS } from "./connection.ts";
import { connectScreen, type Connection, type ScreenSent } from "./client.ts";
import type { TransportHandlers } from "./transport.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("開いているあいだ5秒ごとにハートビートを送り、閉じたら止める", () => {
  const sent: string[] = [];
  let handlers: TransportHandlers | undefined;
  const connection = connect<ServerToPhoneMessage, PhoneToServerMessage>({
    open: (h) => {
      handlers = h;
      return { send: (data) => sent.push(data) > 0, close: () => {} };
    },
    schema: ServerToPhoneMessage,
    onMessage: () => {},
  });

  handlers!.onOpen();
  vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
  handlers!.onMessage(HEARTBEAT);
  vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
  expect(sent).toEqual([HEARTBEAT, HEARTBEAT]);

  connection.close();
  expect(vi.getTimerCount()).toBe(0);
});

/** 開いたトランスポートを順に覚える、偽のトランスポート */
function connectFake(
  shouldReconnect?: () => boolean,
  schema: typeof ServerToPhoneMessage | typeof ServerToScreenMessage = ServerToPhoneMessage,
) {
  const opened: { handlers: TransportHandlers; closed: boolean }[] = [];
  const received: unknown[] = [];
  const connection = connect<ServerToPhoneMessage | ServerToScreenMessage, PhoneToServerMessage>({
    open(handlers) {
      const transport = { handlers, closed: false };
      opened.push(transport);
      return {
        send: () => true,
        close: () => {
          transport.closed = true;
        },
      };
    },
    schema,
    onMessage: (message) => received.push(message),
    shouldReconnect,
  });
  return { connection, opened, received };
}

const JOINED = JSON.stringify({ type: "joined", joint: "rightHip" });

test("思いがけず切れたら、1秒・2秒と待ってつなぎ直し、つながったあとのメッセージも渡す", () => {
  const { connection, opened, received } = connectFake();
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 1 });

  vi.advanceTimersByTime(999);
  expect(opened).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(opened).toHaveLength(2);
  opened[1]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 2 });
  // 2回目は1回目より長く待つ
  vi.advanceTimersByTime(1000);
  expect(opened).toHaveLength(2);
  vi.advanceTimersByTime(1000);
  expect(opened).toHaveLength(3);

  opened[2]!.handlers.onOpen();
  opened[2]!.handlers.onMessage(JOINED);
  expect(connection.state).toEqual({ status: "open" });
  expect(received).toEqual([{ type: "joined", joint: "rightHip" }]);
  // 古いトランスポートから遅れて届いたものは捨てる
  opened[0]!.handlers.onMessage(JOINED);
  expect(received).toHaveLength(1);

  connection.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("こちらから閉じたとき・4000 で閉じたときは、つなぎ直さない", () => {
  const byClose = connectFake();
  byClose.opened[0]!.handlers.onOpen();
  byClose.connection.close();
  byClose.opened[0]!.handlers.onClose({ code: 1000, reason: "" });
  expect(byClose.connection.state).toEqual({ status: "closed", code: 1000, reason: "" });

  const replaced = connectFake();
  replaced.opened[0]!.handlers.onOpen();
  replaced.opened[0]!.handlers.onClose({ code: 4000, reason: "" });
  expect(replaced.connection.state).toEqual({ status: "closed", code: 4000, reason: "" });

  vi.advanceTimersByTime(60_000);
  for (const { opened } of [byClose, replaced]) expect(opened).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["no-room", "not-owner"])("%s で断られたら、つなぎ直さない", (reason) => {
  const { connection, opened } = connectFake(undefined, ServerToScreenMessage);
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onMessage(JSON.stringify({ type: "rejected", reason }));
  opened[0]!.handlers.onClose({ code: 4001, reason });
  expect(connection.state).toEqual({ status: "closed", code: 4001, reason });
  vi.advanceTimersByTime(60_000);
  expect(opened).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("スクリーンはつなぎ直すたびに、open の通知より先に auth を送る", () => {
  const opened: { handlers: TransportHandlers; sent: string[] }[] = [];
  let connection: Connection<ScreenSent>;
  connection = connectScreen(
    "ABCD",
    {
      onMessage() {},
      onStateChange(state) {
        if (state.status === "open") connection.send({ type: "close-room" });
      },
    },
    {
      baseUrl: "https://example.test",
      screenToken: "test-token",
      transport: () => (handlers) => {
        const sent: string[] = [];
        opened.push({ handlers, sent });
        return { send: (data) => sent.push(data) > 0, close() {} };
      },
    },
  );
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  vi.advanceTimersByTime(1_000);
  opened[1]!.handlers.onOpen();

  for (const { sent } of opened) {
    expect(sent).toEqual(['{"type":"auth","token":"test-token"}', '{"type":"close-room"}']);
  }
  connection.close();
});

test("queued を受け取ってから切れたら、1秒から待ち直す", () => {
  const { connection, opened } = connectFake();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  vi.advanceTimersByTime(1_000);
  opened[1]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 2 });
  vi.advanceTimersByTime(2_000);
  opened[2]!.handlers.onOpen();
  opened[2]!.handlers.onMessage(JSON.stringify({ type: "queued", reason: "full" }));
  opened[2]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 1 });
  vi.advanceTimersByTime(1_000);
  expect(opened).toHaveLength(4);
  connection.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("ハートビートの返事もほかのメッセージも10秒届かなければ、閉じてつなぎ直す", () => {
  const { connection, opened } = connectFake();
  opened[0]!.handlers.onOpen();
  vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
  opened[0]!.handlers.onMessage(HEARTBEAT);

  // 返事が届いてから10秒たつまでは切らない
  vi.advanceTimersByTime(LIVENESS_TIMEOUT_MS - 1);
  expect(connection.state).toEqual({ status: "open" });
  vi.advanceTimersByTime(1);
  expect(opened[0]!.closed).toBe(true);
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 1 });

  vi.advanceTimersByTime(1000);
  expect(opened).toHaveLength(2);
  connection.close();
});

test("shouldReconnect が false なら、トランスポートを開かずに閉じる", () => {
  let allowed = true;
  const { connection, opened } = connectFake(() => allowed);
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  vi.advanceTimersByTime(1000);
  expect(opened).toHaveLength(2);

  opened[1]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 2 });
  allowed = false;
  vi.advanceTimersByTime(2000);
  expect(opened).toHaveLength(2);
  expect(connection.state).toEqual({ status: "closed", code: 1000, reason: "" });
  expect(vi.getTimerCount()).toBe(0);
});

test("checkReconnect は、開いている途中なら閉じず、切れたときに待たずに閉じる", () => {
  let allowed = true;
  const { connection, opened } = connectFake(() => allowed);
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  vi.advanceTimersByTime(1000);
  allowed = false;
  connection.checkReconnect();
  expect(opened[1]!.closed).toBe(false);
  expect(connection.state).toEqual({ status: "reconnecting", attempt: 1 });
  opened[1]!.handlers.onClose({ code: 1006, reason: "" });
  expect(connection.state).toEqual({ status: "closed", code: 1000, reason: "" });
  expect(vi.getTimerCount()).toBe(0);
});

test("checkReconnect は、つなぎ直すのを待っているなら閉じる", () => {
  let allowed = true;
  const { connection, opened } = connectFake(() => allowed);
  opened[0]!.handlers.onOpen();
  opened[0]!.handlers.onClose({ code: 1006, reason: "" });
  allowed = false;
  connection.checkReconnect();
  expect(connection.state).toEqual({ status: "closed", code: 1000, reason: "" });
  expect(opened).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("表に戻って待たずにつなぎ直すときも、shouldReconnect を聞く", async () => {
  const listeners = new Set<() => void>();
  const page = {
    visibilityState: "hidden",
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  // connection.ts は読み込んだときに document を覚えるので、差し替えてから読み込み直す
  vi.stubGlobal("document", page);
  vi.resetModules();
  try {
    const { connect: connectWithPage } = await import("./connection.ts");
    const opened: TransportHandlers[] = [];
    let allowed = true;
    const connection = connectWithPage<ServerToPhoneMessage, PhoneToServerMessage>({
      open(handlers) {
        opened.push(handlers);
        return { send: () => true, close: () => {} };
      },
      schema: ServerToPhoneMessage,
      onMessage: () => {},
      shouldReconnect: () => allowed,
    });
    opened[0]!.onOpen();
    opened[0]!.onClose({ code: 1006, reason: "" });
    expect(connection.state).toEqual({ status: "reconnecting", attempt: 1 });
    allowed = false;

    page.visibilityState = "visible";
    for (const listener of listeners) listener();
    expect(opened).toHaveLength(1);
    expect(connection.state).toEqual({ status: "closed", code: 1000, reason: "" });
    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([
  { type: "room-closed", code: 4003 },
  { type: "left", code: 4004 },
])("$type で全タイマーを止め、通知が欠けても $code で再接続をやめる", ({ type, code }) => {
  for (const notification of [true, false]) {
    const { connection, opened, received } = connectFake();
    opened[0]!.handlers.onOpen();
    if (notification) opened[0]!.handlers.onMessage(JSON.stringify({ type }));
    else opened[0]!.handlers.onClose({ code, reason: type });
    expect(connection.state).toEqual({ status: "closed", code, reason: type });
    if (notification) {
      expect(received).toEqual([{ type }]);
      expect(opened[0]!.closed).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(opened).toHaveLength(1);
  }
});
