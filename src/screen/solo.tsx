import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { preloadPuppeteerArt } from "../phone/PuppeteerDiagram.tsx";
import { applyFontSet } from "../shared/fonts/fonts.ts";
import { ghostTracks } from "./game/ai/ghost.ts";
import { theoryRecord } from "./game/ai/theory-records.ts";
import { ghostArt } from "./game/ghost-art/ghost-art.ts";
import { screenLayoutCssVars } from "./game/index.ts";
import { SoloApp } from "./ui/SoloApp.tsx";
import { ScreenSession } from "./ui/session.ts";
import {
  parseSoloDemoResult,
  parseSoloRankingLayout,
  PHONE_LAYOUT_QUERY,
  TOUCH_QUERY,
} from "./ui/soloPad.ts";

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

if (matchMedia(PHONE_LAYOUT_QUERY).matches) preloadPuppeteerArt();
// 見本がゴールしたときの結果の見せ方（?demoresult=a|b）
const demoResult = parseSoloDemoResult(location.search);
const rankingLayout = parseSoloRankingLayout(location.search);

// Canvas は React の外に置き、入力とゲームはセッションに任せる
const session = new ScreenSession(document.getElementById("stage")!, false, undefined, undefined, {
  solo: true,
  // 指で触る端末では、スマホの関節のボタンにキーの字が無いので、上の手首の札にも字を出さない
  soloKeyLabels: !matchMedia(TOUCH_QUERY).matches,
  demoRecords: theoryRecord,
  // AI の影
  ghost: { art: ghostArt(), ...ghostTracks(theoryRecord) },
});
session.open();
import.meta.hot?.dispose(() => session.dispose());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SoloApp session={session} demoResult={demoResult} rankingLayout={rankingLayout} />
  </StrictMode>,
);
