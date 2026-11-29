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
