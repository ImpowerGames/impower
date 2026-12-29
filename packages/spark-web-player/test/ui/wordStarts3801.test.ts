import { afterEach, describe, expect, test } from "vitest";
import { LEAVING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/leavingCondition";
import { STYLE_IMAGE_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { WordStarts } from "../../src/app/managers/WordStarts";

const pictureIn = (attribute?: string) => {
  const side = document.createElement("div");
  if (attribute) {
    side.setAttribute(attribute, "");
  }
  const art = document.createElement("div");
  art.setAttribute(STYLE_IMAGE_ATTRIBUTE, "");
  const span = document.createElement("span");
  art.append(span);
  side.append(art);
  return { side, span };
};

const startsBeside = async (attribute: string | undefined, waits: "resize" | "motion", behind = 0, drawn = false) => {
  const screen = document.createElement("div");
  const text = document.createElement("div");
  const { side, span } = pictureIn(attribute);
  screen.append(side, text);
  document.body.append(screen);
  const elements: Record<string, HTMLElement> = { screen, text };
  const revealed: number[] = [];
  const starts = new WordStarts({
    element: (id) => elements[id],
    now: () => 1000,
    preciseNow: (now) => now + behind,
    outputLatency: () => 0,
    paused: () => false,
    lag: () => 0,
    restartsAt: () => undefined,
    firesAt: () => undefined,
    bendsFrom: () => undefined,
    displayTime: (time) => time,
    clockTime: (shown) => shown,
    waits: () => false,
    layersIn: () => [{ span, changeLeft: () => 600, holdsChange: () => !drawn } as never],
    reveal: (_, start) => revealed.push(start),
    keepsSize: () => false,
    answer: () => {},
  });
  const answered = starts.ask({ texts: [{ elements: ["text"], waits, until: ["screen"] }], line: 1000 });
  starts.start({ time: 1000 }, true);
  const { line, ...waited } = await answered;
  expect(revealed).toEqual([waited[waits]]);
  return waited[waits]! - line;
};

describe("a style's picture that changes beside a text (I-3801)", () => {
  afterEach(() => document.body.replaceChildren());

  test.each([
    ["resize", "stays", undefined, 600],
    ["motion", "stays", undefined, 600],
    ["resize", "leaves", LEAVING_ATTRIBUTE, 10],
    ["motion", "leaves", LEAVING_ATTRIBUTE, 600],
  ] as const)("start_after = %s, where the element that draws it %s", async (waits, _, attribute, waited) => {
    expect(await startsBeside(attribute, waits)).toBe(waited);
  });

  test.each([
    [8, 600],
    [16, 600],
    [400, 1000],
    [1200, 1800],
  ])("a bend that starts with a line shown %i ms after the last painted frame", async (behind, waited) => {
    expect(await startsBeside(undefined, "resize", behind)).toBeCloseTo(waited);
  });

  test.each([8, 16, 400])("a bend the last painted frame already draws, %i ms after that frame", async (behind) => {
    expect(await startsBeside(undefined, "resize", behind, true)).toBeCloseTo(600);
  });
});
