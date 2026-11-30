import { expect, test } from "vite-plus/test";
import { Camera, CAMERA, frameLayout, SOLO_PORTRAIT_FRAMING } from "./camera.ts";
import { SCREEN_LAYOUT, screenScale } from "./layout.ts";

test("ロビーでは胴が動いてもスタートラインを中央に置く", () => {
  const camera = new Camera();
  camera.setScene("lobby", 0);
  expect(camera.centerM(2, 1000, 100, 0)).toBeCloseTo(-1);
  expect(camera.centerM(3, 1000, 100, 100)).toBeCloseTo(-1);
});

test.each(["countdown", "playing", "result"] as const)(
  "%s では胴を追い、最初の描画は補間なしで位置を決める",
  (scene) => {
    const camera = new Camera();
    camera.setScene(scene, 100);
    expect(camera.centerM(3, 1000, 100, 100)).toBe(3);
    expect(camera.centerM(4, 1000, 100, 200)).toBe(4);
  },
);

test("画面が切り替わると、直前に描いた位置から 0.4 秒かけて移る", () => {
  const camera = new Camera();
  camera.centerM(0, 1000, 100, 0);
  camera.setScene("countdown", 100);
  expect(camera.centerM(3, 1000, 100, 100)).toBeCloseTo(-1);
  expect(camera.centerM(3, 1000, 100, 300)).toBeCloseTo(2.5);
  expect(camera.centerM(3, 1000, 100, 500)).toBe(3);
});

test("補間の途中で胴が動くと、そのフレームの位置に向かって移る", () => {
  const camera = new Camera();
  camera.centerM(0, 1000, 100, 0);
  camera.setScene("playing", 100);
  camera.centerM(3, 1000, 100, 100);
  expect(camera.centerM(7, 1000, 100, 300)).toBeCloseTo(6);
  expect(camera.centerM(8, 1000, 100, 500)).toBe(8);
});

test.each([
  [1280, 720],
  [844, 390],
  [568, 320],
  [1920, 1080],
])(
  "切り取り方を渡さなければ、%i×%i は今までどおり 9 m 分を幅に入れ、下の帯の上を地面にする",
  (w, h) => {
    const ui = screenScale(w, h);
    const groundY = h - SCREEN_LAYOUT.bandHeight * ui;
    expect(frameLayout(w, h)).toEqual({
      ui,
      sceneryUi: ui,
      groundY,
      pxPerM: Math.min(w / 9, groundY / 3.6),
      followX: CAMERA.followX,
    });
  },
);

test("ひとりで遊ぶページの縦向きは、幅を狭く切っておじさんと背景を大きくし、地面を広く見せる", () => {
  const plain = frameLayout(568, 728);
  const portrait = frameLayout(568, 728, SOLO_PORTRAIT_FRAMING);
  expect(portrait.ui).toBe(plain.ui);
  expect(portrait.pxPerM).toBeGreaterThan(plain.pxPerM * 1.8);
  expect(portrait.sceneryUi).toBeGreaterThan(plain.sceneryUi);
  expect(728 - portrait.groundY).toBeGreaterThan(728 - plain.groundY);
});

test("ロビーでは、胴を置く位置を変えてもスタートラインを中央に置く", () => {
  const camera = new Camera();
  const followX = SOLO_PORTRAIT_FRAMING.followX;
  const centerM = camera.centerM(2, 568, 120, 0, followX);
  expect(568 * followX - centerM * 120).toBeCloseTo(568 / 2);
});
