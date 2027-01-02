import { afterEach, describe, expect, test } from "vitest";
import { LEAVING_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/leavingCondition";
import { STYLE_IMAGE_ATTRIBUTE } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { StartWordsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/StartWordsMessage";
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

const startsBeside = async (attribute: string | undefined, waits: "resize" | "motion", behind = 0, drawn = false, open: (starts: WordStarts) => void = (starts) => starts.opened()) => {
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
    bendsFrom: () => undefined,
    displayTime: (time) => time,
    clockTime: (shown) => shown,
    waits: () => false,
    layersIn: () => [{ span, changeLeft: () => 600, holdsChange: () => !drawn } as never],
    reveal: (_, start) => revealed.push(start),
    held: () => undefined,
    behind: () => 0,
    keepsSize: () => false,
    answer: () => {},
  });
  const answered = starts.ask({ texts: [{ elements: ["text"], waits, until: ["screen"] }], line: 1000 });
  open(starts);
  const { line, ...waited } = await answered;
  expect(revealed).toEqual([waited[waits]]);
  return waited[waits]! - line;
};

describe("words asked for with their entry, ahead of the sound (I-4855)", () => {
  test.each([
    [0, 1290],
    [100, 1290],
    [900, 1700],
  ])("a pause of %i ms before the first word counts from the line, not from the entry", (hold, starts) => {
    const text = document.createElement("div");
    const revealed: number[] = [];
    const answers: unknown[] = [];
    const words = new WordStarts({
      element: (id) => (id === "text" ? text : undefined),
      now: () => 1000,
      preciseNow: (now) => now,
      outputLatency: () => 250,
      paused: () => false,
      lag: () => 0,
      restartsAt: () => undefined,
        bendsFrom: () => undefined,
      displayTime: (time) => time + 250,
      clockTime: (shown) => shown - 250,
      waits: () => false,
      layersIn: () => [],
      reveal: (_, start) => revealed.push(start),
      held: () => undefined,
      behind: () => 0,
      keepsSize: () => true,
      answer: (_, starts) => answers.push(starts),
    });
    const ask = StartWordsMessage.type.request({ texts: [{ elements: ["text"], waits: "resize", until: [], hold }], line: 550 });
    const batch = { time: 1040 };
    const plan = new Map();
    words.foresee(batch, [ask], plan, 0);
    expect(answers).toEqual([{ line: 550, resize: 1040 }]);
    expect(plan.get(ask)).toBe("skip");
    words.start(batch);
    expect(revealed).toEqual([starts - hold]);
  });
});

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

  test.each([
    [8, 600],
    [16, 600],
    [400, 600 + 400 - 1000 / 60],
  ])("a bend that stands at its first step until the game goes on, %i ms after the last painted frame", async (behind, waited) => {
    expect(await startsBeside(undefined, "resize", behind, false, (starts) => starts.resume())).toBeCloseTo(waited);
  });

  test.each([8, 16, 400])("a bend the last painted frame already draws, %i ms after that frame", async (behind) => {
    expect(await startsBeside(undefined, "resize", behind, true)).toBeCloseTo(600);
  });
});
