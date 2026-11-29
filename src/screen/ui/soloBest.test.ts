import { expect, it, vi } from "vite-plus/test";
import { readSoloBest, recordSoloResult } from "./soloBest.ts";

function memory() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
  };
  return { getStorage: () => storage as unknown as Storage, values, setItem: storage.setItem };
}

it("転倒・座り込みでは、種目ごとに一番長い距離を残す", () => {
  const { getStorage } = memory();
  recordSoloResult(getStorage, "normal", { outcome: "fell", distanceM: 1 });
  expect(recordSoloResult(getStorage, "normal", { outcome: "sat", distanceM: 2 })).toEqual({
    best: { kind: "distance", distanceM: 2 },
    previous: { kind: "distance", distanceM: 1 },
    isNew: true,
    storage: "ok",
  });
  expect(recordSoloResult(getStorage, "normal", { outcome: "fell", distanceM: 1 }).isNew).toBe(
    false,
  );
  expect(readSoloBest(getStorage, "hard").best).toBeUndefined();
});

it("ゴールを距離より優先し、ゴール同士では速い方を残す", () => {
  const { getStorage } = memory();
  recordSoloResult(getStorage, "normal", { outcome: "fell", distanceM: 9.99 });
  const goal = (timeMs: number) =>
    recordSoloResult(getStorage, "normal", { outcome: "goal", distanceM: 10, timeMs });
  expect(goal(12_000).isNew).toBe(true);
  expect(goal(11_000).isNew).toBe(true);
  expect(goal(11_000).isNew).toBe(false);
  expect(goal(13_000).isNew).toBe(false);
  expect(recordSoloResult(getStorage, "normal", { outcome: "fell", distanceM: 9.99 }).best).toEqual(
    {
      kind: "goal",
      timeMs: 11_000,
    },
  );
});

it.each(["{", "null", "42", '{"kind":"goal","timeMs":"300"}'])(
  "壊れた記録 %s を読み飛ばす",
  (value) => {
    const { getStorage, values } = memory();
    values.set("funyaoji:solo-best:normal", value);
    expect(readSoloBest(getStorage, "normal")).toEqual({ best: undefined, storage: "ok" });
  },
);

it.each([
  '{"kind":"goal","timeMs":0}',
  '{"kind":"goal","timeMs":-1}',
  '{"kind":"goal","timeMs":1.5}',
  '{"kind":"goal","timeMs":1e100}',
  '{"kind":"distance","distanceM":-0.5}',
  '{"kind":"distance","distanceM":10}',
  '{"kind":"distance","distanceM":1e100}',
])("走りで出ない記録 %s は無いものとして扱い、次の走りで書き換える", (value) => {
  const { getStorage, values } = memory();
  values.set("funyaoji:solo-best:normal", value);
  expect(readSoloBest(getStorage, "normal").best).toBeUndefined();
  expect(recordSoloResult(getStorage, "normal", { outcome: "fell", distanceM: 1 })).toMatchObject({
    best: { kind: "distance", distanceM: 1 },
    isNew: true,
  });
});

it("切断は記録しない", () => {
  const { getStorage, setItem } = memory();
  expect(
    recordSoloResult(getStorage, "normal", { outcome: "disconnected", distanceM: 3 }).isNew,
  ).toBe(false);
  expect(setItem).not.toHaveBeenCalled();
});

it("ストレージ取得・読み込み・書き込みの例外を返り値で知らせる", () => {
  const fail = () => {
    throw new Error("記録を使えません");
  };
  const result = { outcome: "fell", distanceM: 4 } as const;
  expect(readSoloBest(fail, "normal").storage).toBe("unavailable");
  expect(readSoloBest(() => ({ getItem: fail }) as unknown as Storage, "normal").storage).toBe(
    "unavailable",
  );
  expect(
    recordSoloResult(
      () => ({ getItem: () => null, setItem: fail }) as unknown as Storage,
      "normal",
      result,
    ),
  ).toMatchObject({
    best: undefined,
    isNew: false,
    storage: "unavailable",
  });
});
