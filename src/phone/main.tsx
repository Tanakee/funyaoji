import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyFontSet } from "../shared/fonts/fonts.ts";
import { PhoneApp } from "./PhoneApp.tsx";
import { parseRoom } from "./model.ts";
import "./phone.css";

void applyFontSet();

// iOS の Safari は、user-scalable=no を無視してピンチで拡大する。ジェスチャーごと止める
document.addEventListener("gesturestart", (event) => event.preventDefault());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PhoneApp room={parseRoom(location.search)} />
  </StrictMode>,
);
