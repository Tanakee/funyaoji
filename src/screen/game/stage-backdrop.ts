import { Container, type Renderer } from "pixi.js";
import { createBackdrop, type Backdrop } from "./backdrop.ts";
import type { Stage } from "./stage.ts";
import { createStationBackdrop } from "./station-backdrop.ts";
import type { StationLabel } from "./station-notice.ts";

export function createStageBackdrop(
  renderer: Renderer,
  label: StationLabel,
): Backdrop & { noticeLayer: Container; setStage(stage: Stage): void; rebuildTexts(): void } {
  const schoolyard = createBackdrop(renderer);
  const back = new Container();
  const ground = new Container();
  const front = new Container();
  const noticeLayer = new Container();
  back.addChild(schoolyard.back);
  ground.addChild(schoolyard.ground);
  front.addChild(schoolyard.front);

  let station: ReturnType<typeof createStationBackdrop> | undefined;
  let active = schoolyard;
  function show(backdrop: Backdrop, visible: boolean): void {
    backdrop.back.visible = visible;
    backdrop.ground.visible = visible;
    backdrop.front.visible = visible;
  }

  return {
    back,
    ground,
    front,
    noticeLayer,
    setStage(stage) {
      let next = schoolyard;
      if (stage === "station") {
        if (!station) {
          station = createStationBackdrop(renderer, label);
          noticeLayer.addChild(station.notice.node);
          back.addChild(station.back);
          ground.addChild(station.ground);
          front.addChild(station.front);
        }
        next = station;
      }
      if (next === active) return;
      show(active, false);
      show(next, true);
      active = next;
      noticeLayer.visible = stage === "station";
      if (import.meta.env.DEV && stage === "schoolyard") delete window.__funyaojiStation;
    },
    update(frame) {
      active.update(frame);
    },
    setBuntingVisible(visible) {
      schoolyard.setBuntingVisible(visible);
    },
    setSeats(seats) {
      schoolyard.setSeats(seats);
    },
    rebuildTexts() {
      station?.notice.rebuildText();
    },
    destroy() {
      station?.destroy();
      schoolyard.destroy();
      back.destroy();
      ground.destroy();
      front.destroy();
      noticeLayer.destroy();
      if (import.meta.env.DEV) delete window.__funyaojiStation;
    },
  };
}
