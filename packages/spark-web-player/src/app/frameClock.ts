import {
  Clock,
  type ClockSource,
} from "../../../spark-engine/src/game/core/classes/Clock";

export const frameTime: ClockSource = {
  get currentTime() {
    return Number(document.timeline?.currentTime ?? performance.now()) / 1000;
  },
};

export const createFrameClock = () =>
  new Clock(frameTime, (callback) => window.requestAnimationFrame(callback));
