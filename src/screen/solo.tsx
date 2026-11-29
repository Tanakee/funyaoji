import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyFontSet } from "../shared/fonts/fonts.ts";
import { screenLayoutCssVars } from "./game/index.ts";
import { SoloApp } from "./ui/SoloApp.tsx";
import { ScreenSession } from "./ui/session.ts";

void applyFontSet();

for (const [key, value] of Object.entries(screenLayoutCssVars())) {
  document.documentElement.style.setProperty(key, value);
}

// 縦向きでは、ゲームの画面を 568×320（いちばん狭い横向きのスマホと同じ 16:9）で描き、幅に合わせて縮めて上に置く（solo.css の #stage）。
// 幅の比は CSS だけでは出せないので、ここで渡す
const SOLO_STAGE_WIDTH = 568;
function fitStage() {
  const scale = document.documentElement.clientWidth / SOLO_STAGE_WIDTH;
  document.documentElement.style.setProperty("--solo-stage-scale", String(scale));
}
fitStage();
window.addEventListener("resize", fitStage);

// Canvas は React の外に置き、入力とゲームはセッションに任せる
const session = new ScreenSession(document.getElementById("stage")!, false, undefined, undefined, {
  solo: true,
});
session.open();
import.meta.hot?.dispose(() => session.dispose());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoloApp session={session} />
  </StrictMode>,
);
