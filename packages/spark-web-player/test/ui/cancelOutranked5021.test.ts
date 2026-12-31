import { describe, expect, test, vi } from "vitest";
import { cancelOutranked } from "../../../spark-dom/src/utils/continueLook";

const running = (element: Element, property: string, { transition = false, progress = 0.5 as number | null } = {}) => ({
  ...(transition ? { transitionProperty: property } : {}),
  effect: {
    target: element,
    getKeyframes: () => [{ [property.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase())]: "0" }],
    getComputedTiming: () => ({ progress }),
  },
  cancel: vi.fn(),
});

const turned = (property: string, over: { property: string; progress?: number | null }, standsBefore = true) => {
  const element = {} as Element & { getAnimations: () => Animation[] };
  const transition = running(element, property, { transition: true });
  const animation = running(element, over.property, { progress: over.progress });
  element.getAnimations = () => [transition, animation] as unknown as Animation[];
  cancelOutranked(element, new Set(standsBefore ? [transition as unknown as Animation] : []));
  expect(animation.cancel).not.toHaveBeenCalled();
  return transition.cancel.mock.calls.length;
};

describe("the transitions of an element that comes back (I-5021)", () => {
  test.each([
    ["ends one that another animation hides", "opacity", { property: "opacity" }, true, 1],
    ["ends one of a property written in two words", "background-color", { property: "background-color" }, true, 1],
    ["keeps one of a property that no other animation sets", "background-color", { property: "opacity" }, true, 0],
    ["keeps one while the other animation is still waiting and sets nothing", "background-color", { property: "background-color", progress: null }, true, 0],
    ["keeps one that the return itself has started", "opacity", { property: "opacity" }, false, 0],
  ])("%s", (_, property, over, standsBefore, cancelled) => {
    expect(turned(property, over, standsBefore)).toBe(cancelled);
  });
});
