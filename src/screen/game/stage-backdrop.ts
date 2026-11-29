import { Container, type Renderer } from "pixi.js";
import { createBackdrop, type Backdrop } from "./backdrop.ts";
import type { Stage } from "./stage.ts";
import { createStationBackdrop } from "./station-backdrop.ts";

export function createStageBackdrop(
  renderer: Renderer,
): Backdrop & { setStage(stage: Stage): void } {
  const schoolyard = createBackdrop(renderer);
  const back = new Container();
  const ground = new Container();
  const front = new Container();
  back.addChild(schoolyard.back);
  ground.addChild(schoolyard.ground);
  front.addChild(schoolyard.front);

  let station: Backdrop | undefined;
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
    setStage(stage) {
      let next = schoolyard;
      if (stage === "station") {
        if (!station) {
          station = createStationBackdrop(renderer);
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
    destroy() {
      station?.destroy();
      schoolyard.destroy();
      back.destroy();
      ground.destroy();
      front.destroy();
    },
  };
}
