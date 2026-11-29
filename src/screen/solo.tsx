import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { preloadPuppeteerArt } from "../phone/PuppeteerDiagram.tsx";
import { applyFontSet } from "../shared/fonts/fonts.ts";
import { screenLayoutCssVars } from "./game/index.ts";
import { SoloApp } from "./ui/SoloApp.tsx";
import { ScreenSession } from "./ui/session.ts";
import { parseSoloPad, PHONE_LAYOUT_QUERY, showsKeyLetters, TOUCH_QUERY } from "./ui/soloPad.ts";

void applyFontSet();

for (const [key, value] of Object.entries(screenLayoutCssVars())) {
  document.documentElement.style.setProperty(key, value);
}

// 縦向きでは、ゲームの画面を幅 568px（いちばん狭い横向きのスマホと同じ幅）の縦長で描き、幅に合わせて縮めて上に置く（solo.css の #stage）。
// 手と札の大きさを横向きのスマホとそろえるため。幅の比は CSS だけでは出せないので、ここで渡す
const SOLO_STAGE_WIDTH = 568;
const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
const portrait = matchMedia("(orientation: portrait)");
function fitStage() {
  const scale = document.documentElement.clientWidth / SOLO_STAGE_WIDTH;
  document.documentElement.style.setProperty("--solo-stage-scale", String(scale));
  // 縦向きだけ、ノッチと下のバーの所まで使い、env(safe-area-inset-*) で避ける（solo.css）。横向きは今までどおり
  viewport?.setAttribute(
    "content",
    `width=device-width, initial-scale=1.0${portrait.matches ? ", viewport-fit=cover" : ""}`,
  );
}
fitStage();
window.addEventListener("resize", fitStage);

// スマホの関節のボタンの見せ方（?pad=a|b|c）。指で触る端末でキーの字の無いボタンにしたら、上の手首の札にも字を出さない
const pad = parseSoloPad(location.search);
if (pad !== "c" && matchMedia(PHONE_LAYOUT_QUERY).matches) preloadPuppeteerArt();

// Canvas は React の外に置き、入力とゲームはセッションに任せる
const session = new ScreenSession(document.getElementById("stage")!, false, undefined, undefined, {
  solo: true,
  soloKeyLabels: showsKeyLetters(pad, matchMedia(TOUCH_QUERY).matches),
});
session.open();
import.meta.hot?.dispose(() => session.dispose());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoloApp session={session} pad={pad} />
  </StrictMode>,
);
