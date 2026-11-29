import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyFontSet } from "../shared/fonts/fonts.ts";
import { preloadHandModel } from "./camera/camera.ts";
import { PhoneApp } from "./PhoneApp.tsx";
import { parseRoom } from "./model.ts";
import "./phone.css";

void applyFontSet();

// iOS の Safari は、user-scalable=no を無視してピンチで拡大する。ジェスチャーごと止める
document.addEventListener("gesturestart", (event) => event.preventDefault());

const room = parseRoom(location.search);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PhoneApp room={room} />
  </StrictMode>,
);

// QR コードから開いたら（ルームコードがあれば）、カメラの手のモデルを裏で読み込み始める。
// 途中参加でカメラの回に入っても、モデルを待たずに遊べるようにする（docs/game.md の「カメラ」）。
// 最初の画面を出すのを遅らせないよう、手が空いてから始める
if (room !== undefined) {
  const idle = globalThis.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 500));
  idle(preloadHandModel);
}
