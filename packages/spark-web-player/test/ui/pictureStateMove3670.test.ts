import { afterEach, describe, expect, test } from "vitest";
import { movePictureState, pictureZoomReach, placePicture, scheduleTravel, type PlayedTravel } from "../../../spark-dom/src/utils/placePicture";
import { installJSDOM } from "./domTestHarness";

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

const played = (): PlayedTravel & { keyframes: Keyframe[][]; cancelled: boolean } => {
  const record = { keyframes: [] as Keyframe[][], cancelled: false };
  const animation = {
    startTime: 0,
    playState: "running",
    effect: {
      getTiming: () => ({ delay: 100 }),
      getComputedTiming: () => ({ progress: 0 }),
      setKeyframes: (keyframes: Keyframe[]) => record.keyframes.push(keyframes),
    },
    cancel: () => {
      record.cancelled = true;
    },
  } as unknown as Animation;
  return Object.assign(record, { animation, drop: () => {} });
};

describe("a picture replaced by its redrawn copy keeps its framing and its moves (#3670)", () => {
  test("a move scheduled on the old picture starts on its replacement, which can then be placed again", () => {
    const env = installJSDOM();
    restore = env.restore;
    const doc = env.overlay.ownerDocument;
    const old = doc.createElement("span");
    const next = doc.createElement("span");
    env.overlay.append(old, next);
    placePicture(old, { x: 0.5, y: 0.5, zoom: 1 });
    const travel = played();
    const destination = { framing: { x: 0.5, y: 0.5, zoom: 2 } };
    const start = scheduleTravel(old, destination, travel, [destination]);
    movePictureState(old, next);
    expect(pictureZoomReach(old)).toBe(1);
    expect(pictureZoomReach(next)).toBe(2);
    start();
    expect(travel.cancelled).toBe(false);
    expect(travel.keyframes).toHaveLength(1);
    expect(next.style.getPropertyValue("scale")).toBe("2");
    placePicture(next, { x: 0.5, y: 0.5, zoom: 3 });
    expect(travel.cancelled).toBe(true);
    expect(next.style.getPropertyValue("scale")).toBe("3");
  });
});
