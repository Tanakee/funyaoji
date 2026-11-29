import { describe, expect, it } from "vite-plus/test";
import { estimateRequests, UsageEstimate, USAGE_STORAGE_KEY } from "./usage.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe("Cloudflare の使用量の見積もり", () => {
  it("接続・HTTP・アラームとメッセージ20通ごとの件数を足す", () => {
    expect(
      estimateRequests({
        connections: 2,
        http: 3,
        alarms: 5,
        sent: 10,
        received: 100,
        phoneHeartbeats: 120,
      }),
    ).toBe(21.5);
    const usage = new UsageEstimate(0, () => undefined);
    usage.setPhones(4, 0);
    usage.socketOpened(0);
    usage.record("http", 0, 2);
    usage.record("sent", 1_000, 10);
    usage.record("received", 1_000, 100);
    usage.setPhones(2, 30_000);
    usage.socketClosed(60_000);
    expect(usage.read(120_000)).toMatchObject({
      tab: 15.3,
      counts: { connections: 1, http: 2, alarms: 5, phoneHeartbeats: 36, sent: 10, received: 100 },
    });
  });

  it("別のタブの保存に差分だけ足し、UTC 0時に今日の値をリセットする", () => {
    const midnight = Date.UTC(2026, 10, 29);
    const storage = memoryStorage();
    const a = new UsageEstimate(midnight - 5_000, () => storage);
    const b = new UsageEstimate(midnight - 5_000, () => storage);
    a.record("http", midnight - 5_000, 2);
    b.record("http", midnight - 4_000, 2);
    a.flush(midnight - 3_000);
    b.flush(midnight - 2_000);
    a.flush(midnight - 1_000);
    expect(a.read(midnight - 1_000)).toMatchObject({ tab: 2, today: 4 });
    a.record("http", midnight);
    a.flush(midnight + 1_000);
    expect(a.read(midnight + 1_000)).toMatchObject({ tab: 3, today: 1 });
    expect(JSON.parse(storage.getItem(USAGE_STORAGE_KEY)!)).toEqual({
      day: "2026-11-29",
      requests: 1,
    });
  });

  it("UTC 0時をまたいだ接続は今日の経過時間だけを今日に足す", () => {
    const midnight = Date.UTC(2026, 10, 29);
    const storage = memoryStorage();
    const usage = new UsageEstimate(midnight - 30_000, () => storage);
    usage.socketOpened(midnight - 30_000);
    usage.flush(midnight + 30_000);
    expect(usage.read(midnight + 30_000)).toMatchObject({ tab: 6, today: 2.5 });
  });

  it("保存できなくてもタブ内の計測を続け、保存が戻ったら差分を足す", () => {
    const storage = memoryStorage();
    let writable = false;
    const usage = new UsageEstimate(0, () => ({
      getItem: storage.getItem,
      setItem(key, value) {
        if (!writable) throw new Error("保存できない");
        storage.setItem(key, value);
      },
    }));
    usage.record("http", 0, 2);
    usage.flush(5_000);
    expect(usage.read(5_000)).toMatchObject({ tab: 2, today: undefined });
    writable = true;
    usage.flush(10_000);
    expect(usage.read(10_000)).toMatchObject({ tab: 2, today: 2 });
  });
});
