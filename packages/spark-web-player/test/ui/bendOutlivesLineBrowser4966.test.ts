// @vitest-environment node
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BendSample } from "./harness/styleBendPage";
import { BendStage, CHOICE, FRAME, GUEST, PICTURES, SHAPES, expectBendsWithSize, expectEnds, expectStartsToBend, firstWhere, picture, reads, told, type Probe, type Shape } from "./harness/styleBendStage";

const BEND_MS = 600;

const story = (box: string, lines: string[], extra = "") => `${FRAME(box, BEND_MS / 1000)}${extra}
scene start
  SAM: Hello there.
${lines.map((line) => `  ${line}`).join("\n")}
  SAM: Back again.
end
`;

const OPENS = "[[open textbox to action]]";

const LONG = "They leave by the door at the back of the hall.";

const SHOWS = `
replace layout main {
  ribbon { image }
  if armed then
    alarm { text "Armed" }
  end
}

`;

const showing = (name: string) => `image = "${picture("speech")}"
  (@showing(${name})) { image = "${picture("action")}" }`;

const ANSWERS_AFTER_MS = 30;

const WIDTH_READ_TO_PX = 1;

const ENOUGH_FRAMES = 3;

const SAMPLED = [
  ["", 0],
  [", when the first frames of the bend go by unsampled (I-5013)", 2],
] as const;

const ON_TIME_OR_LATE = [
  ["", 0],
  [", when a sample is taken late and the next frame is drawn late (I-5122)", 100],
] as const;

let stage: BendStage;

beforeAll(async () => {
  stage = await BendStage.open();
}, 180_000);

afterAll(async () => {
  await stage?.close();
}, 60_000);

const played = (source: string, work: (probe: Probe) => Promise<void>, play = true) =>
  stage.played(
    source,
    async (probe) => {
      await probe("makeAnswersLate", ANSWERS_AFTER_MS);
      await work(probe);
    },
    play,
  );

const firstTyped = (frames: BendSample[][]) => {
  const cleared = firstWhere(frames, ({ letters }) => letters === 0);
  return frames.findIndex(([sample], i) => i > cleared && sample!.letters > 0);
};

const expectAtRest = (frames: BendSample[][], shape: Shape) => expect(Math.abs(frames[0]![0]!.wide - SHAPES[shape]), told(frames)).toBeLessThan(1);

function expectBends(frames: BendSample[][], from: Shape, to: Shape) {
  const [start, end] = [SHAPES[from], SHAPES[to]];
  const [low, high] = [Math.min(start, end) + 2, Math.max(start, end) - 2];
  const between = frames.map(([sample]) => sample!).filter(({ wide }) => wide > low && wide < high);
  expect(new Set(between.map(({ wide }) => wide)).size, told(frames)).toBeGreaterThan(8);
  const [first, last] = [between[0]!, between.at(-1)!];
  const share = Math.abs((last.wide - first.wide) / (end - start));
  expect(last.drawn - first.drawn, told(frames)).toBeGreaterThan(BEND_MS * share * 0.75);
}

function expectNoJump(frames: BendSample[][], perMs: number) {
  const jumps = frames.slice(2).flatMap(([sample], i) => {
    const before = frames[i + 1]![0]!;
    const passed = sample!.drawn - before.drawn;
    return Math.abs(sample!.wide - before.wide) > passed * perMs + WIDTH_READ_TO_PX ? [`${before.at} ms ${before.wide} to ${sample!.wide}`] : [];
  });
  expect(jumps, told(frames)).toEqual([]);
}

function expectWordsWait(frames: BendSample[][], to: Shape) {
  const typed = firstTyped(frames);
  expect(typed, told(frames)).toBeGreaterThan(0);
  expect(frames.slice(typed).every(([sample]) => reads(sample, to)), told(frames)).toBe(true);
}

describe("how far a picture may move between two drawn frames (I-5122)", () => {
  const moves = (drawn: number, wide: number) =>
    [
      { at: 286.5, drawn: 6220.4, wide: 76.9 },
      { at: 305.4, drawn: 6237.1, wide: 75.1 },
      { at: 319, drawn, wide },
    ].map((sample) => [{ width: 320, shown: picture("action"), presence: null, opacity: 1, pictured: 1, letters: 21, leaving: false, unfitted: 0, ...sample }]);

  test.each([
    ["a frame drawn late, with the picture as far along as its speed takes it", 6287, 70, false],
    ["a frame drawn late, with the picture further along", 6287, 67, true],
    ["a frame drawn on time, with the picture as far along as in the late one", 6253.8, 70, true],
  ])("%s", (_, drawn, wide, jumps) => {
    const check = expect(() => expectNoJump(moves(drawn, wide), 0.1));
    if (jumps) {
      check.toThrow("305.4 ms 75.1 to");
    } else {
      check.not.toThrow();
    }
  });
});

describe("in Chromium, a box's picture bends on beside the line that follows the one that changed it (#4966)", () => {
  test.each([
    ["a directive on a row of its own", [OPENS, LONG]],
    ["a directive on the row of the words", [`${OPENS} ${LONG}`]],
    ["a directive that waits", [`${OPENS.replace("]]", " wait]]")}`, LONG]],
    ["two directives on rows of their own", [OPENS, "[[hide ribbon]]", LONG]],
  ])("%s opens the layout: picture and size start together, and the words wait for both", async (_, lines) => {
    await played(story(CHOICE, lines, SHOWS), async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 1300);
      expectAtRest(frames, "speech");
      expectBends(frames, "speech", "action");
      expectBendsWithSize(frames);
      expectNoJump(frames, 0.1);
      expectWordsWait(frames, "action");
      await expectEnds(probe, frames, "action");
    });
  }, 60_000);

  test.each([
    ["a `[[show]]`", "ribbon", ["[[show ribbon bunny]]"]],
    ["a variable", "alarm", ["& armed = true"]],
  ])("%s on a row of its own changes the style's condition", async (_, name, lines) => {
    const layouts = `${SHOWS}store armed = false\n`;
    const source = story(showing(name), [...lines, `SAM: ${LONG}`], layouts).replace("layouts_initial = { }", `layouts_initial = { "main" }`);
    await played(source, async (probe) => {
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 1300);
      expectAtRest(frames, "speech");
      expectBends(frames, "speech", "action");
      expectNoJump(frames, 0.1);
      expectWordsWait(frames, "action");
      await expectEnds(probe, frames, "action");
    });
  }, 60_000);

  test.each(ON_TIME_OR_LATE)("a click after its words, on a line that changes the picture back, turns the bend round from where it is%s", async (_, late) => {
    await played(story(CHOICE, [OPENS, `<speed=0>${LONG}`]), async (probe) => {
      await probe("makeSampleLate", late);
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 300);
      expect(await probe("lateSamples")).toBe(late > 0 ? 1 : 0);
      const last = frames.at(-1)![0]!;
      expect(last.wide > SHAPES.action + 5 && last.wide < SHAPES.speech - 5, told(frames)).toBe(true);
      await probe("click");
      const turned: BendSample[][] = await probe("watch", ".box", ".frame", 1200);
      const all = [...frames, ...turned];
      expectNoJump(all, 0.1);
      expect(Math.min(...all.map(([sample]) => sample!.wide)), told(all)).toBeGreaterThan(SHAPES.action + 2);
      await expectEnds(probe, all, "speech");
    });
  }, 60_000);

  test.each(SAMPLED)("the next line changes the picture to a third one: it bends there from the one the first bend ends on, and its words wait%s", async (_, missed) => {
    const box = `${CHOICE}\n  (@speaker(mia)) { image = "${picture("small")}" }`;
    await played(story(box, [OPENS, `MIA: ${LONG}`], `define character.mia {\n  name = "MIA"\n}\n`), async (probe) => {
      await probe("makeSamplesMiss", missed);
      const frames: BendSample[][] = await probe("advance", ".box", ".frame", 1500);
      expect(await probe("missedFrames")).toBeGreaterThanOrEqual(missed);
      const turnsSmall = ({ shown }: BendSample) => shown === picture("small");
      expectStartsToBend(frames, turnsSmall, ["action", "small"], BEND_MS);
      const third = frames.slice(firstWhere(frames, turnsSmall));
      expectBends(third, "action", "small");
      expectNoJump(third, 0.05);
      expectWordsWait(frames, "small");
      await expectEnds(probe, frames, "small");
    });
  }, 60_000);

  test.each(SAMPLED)("an element shown on a row of its own bends from its `@initial` picture beside the next line%s", async (_, missed) => {
    await played(GUEST("[[show guest bunny]]", "Quietly.").replace("duration = 0.3", `duration = ${BEND_MS / 1000}`), async (probe) => {
      await probe("makeSamplesMiss", missed);
      const frames: BendSample[][] = await probe("advance", ".box", ".guest", 1300);
      expect(await probe("missedFrames")).toBeGreaterThanOrEqual(missed);
      const arrives = ({ presence, opacity }: BendSample) => presence === "show" && opacity > 0;
      expectStartsToBend(frames, arrives, ["small", "action"], BEND_MS);
      const seen = frames.slice(firstWhere(frames, arrives));
      expectBends(seen, "small", "action");
      expectNoJump(seen, 0.05);
      await expectEnds(probe, frames, "action");
    });
  }, 60_000);
});

describe("in Chromium, what ends the lines since the last click ends a bend that runs on (#4966)", () => {
  const SOURCE = story(CHOICE, [OPENS, LONG]);

  const midway = async (probe: Probe) => {
    const frames: BendSample[][] = await probe("advance", ".box", ".frame", 300);
    const { wide } = frames.at(-1)![0]!;
    expect(wide > SHAPES.action + 5 && wide < SHAPES.speech - 5, told(frames)).toBe(true);
  };

  test("one click", async () => {
    await played(SOURCE, async (probe) => {
      await midway(probe);
      await probe("click");
      const clicked: BendSample[][] = await probe("watch", ".box", ".frame", 200, ENOUGH_FRAMES);
      expect(clicked.slice(2).every(([sample]) => reads(sample, "action") && sample!.letters > 0), told(clicked)).toBe(true);
      await expectEnds(probe, clicked, "action");
    });
  }, 60_000);

  test("a step back to the directive's own row", async () => {
    await played(SOURCE, async (probe) => {
      await midway(probe);
      await probe("stepBack");
      const back: BendSample[][] = await probe("watch", ".box", ".frame", 200, ENOUGH_FRAMES);
      expect(back.every(([sample]) => reads(sample, "action") && sample!.letters === 0), told(back)).toBe(true);
    });
  }, 60_000);

  test("a loaded save", async () => {
    await played(SOURCE, async (probe) => {
      await midway(probe);
      const save = await probe("save");
      await probe("boot", SOURCE, stage.css, PICTURES, save);
      await probe("watch", ".box", ".frame", 150);
      const loaded: BendSample[][] = await probe("watch", ".box", ".frame", 250, ENOUGH_FRAMES);
      expect(loaded.every(([sample]) => reads(sample, "action")), told(loaded)).toBe(true);
      await expectEnds(probe, loaded, "action");
    });
  }, 60_000);

  test("the editor's preview, which shows the line settled", async () => {
    const lineOf = (text: string) => SOURCE.split("\n").findIndex((line) => line.includes(text));
    await played(
      SOURCE,
      async (probe) => {
        await probe("replay", lineOf("Hello there."), lineOf(OPENS), ".box", ".frame", 200, ENOUGH_FRAMES);
        await probe("preview", lineOf(LONG));
        const settled: BendSample[][] = await probe("watch", ".box", ".frame", 200, ENOUGH_FRAMES);
        expect(settled.every(([sample]) => reads(sample, "action") && sample!.letters > 0), told(settled)).toBe(true);
      },
      false,
    );
  }, 60_000);
});
