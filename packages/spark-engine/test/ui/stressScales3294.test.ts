import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const MIA = `define mia as character with
  name = "MIA"
end
`;

const LETTER_PAUSE = 0.025;

const PLAIN = "Hello there my friend";

async function beatOf(line: string, prelude = ""): Promise<Instructions> {
  const h = createHarness(`${MIA}${prelude}\n\nscene start\n  MIA:\n    ${line}\nend\n`);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  return beat!;
}

async function tonesOf(line: string, prelude = ""): Promise<[number, number][]> {
  const beat = await beatOf(line, prelude);
  const event = (beat.audio?.["typewriter"] ?? []).find(
    (e) => e.assets![0]!.split("~")[0]!.endsWith("character"),
  );
  expect(event).toBeTruthy();
  return event!.assets![0]!
    .split("~")
    .slice(1)
    .map((tone) => {
      const [, time, bend] = /^t(.*?)s.*?b(.*)$/.exec(tone)!;
      return [Number(time), Number(bend)];
    });
}

async function stressOf(line: string, prelude = "") {
  const plain = await tonesOf(PLAIN, prelude);
  const tones = await tonesOf(line, prelude);
  expect(tones.length).toBe(plain.length);
  return {
    pitch: Math.max(...tones.map(([, bend]) => bend)),
    pause: tones.at(-1)![0] - plain.at(-1)![0] + LETTER_PAUSE,
  };
}

const typewriter = (settings: Record<string, number>) =>
  `\ndefine typewriter with\n${Object.entries(settings)
    .map(([key, value]) => `  ${key} = ${value}`)
    .join("\n")}\nend\n`;

describe("each emphasis mark's stress pitch and pause scale in typewriter (#3294)", () => {
  test.each([
    [
      "plain",
      PLAIN,
      [[0, 0], [0.07500000000000001, 0], [0.15, 0], [0.22499999999999998, 0], [0.3, 0], [0.37500000000000006, 0], [0.4500000000000001, 0]],
    ],
    [
      "bold, at the pitch a bold word had before #3274",
      "Hello *there* my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 1], [0.22499999999999998, 1], [0.5249999999999999, 0], [0.6, 0], [0.675, 0]],
    ],
    [
      "italic",
      "Hello /there/ my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 0.5], [0.22499999999999998, 0.5], [0.5249999999999999, 0], [0.6, 0], [0.675, 0]],
    ],
    [
      "underline",
      "Hello _there_ my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 0.5], [0.22499999999999998, 0.5], [0.5249999999999999, 0], [0.6, 0], [0.675, 0]],
    ],
    [
      "yelled",
      "Hello THERE my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 0], [0.22499999999999998, 0.5], [0.3, 0], [0.37500000000000006, 0], [0.4500000000000001, 0]],
    ],
    [
      "lilt",
      "Hello~ there my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 0], [0.45000000000000007, 0], [0.5250000000000001, 0], [0.6000000000000002, 0], [0.6750000000000003, 0], [0.7500000000000003, 0]],
    ],
    [
      "strikethrough",
      "Hello -there- my friend",
      [[0, 0], [0.07500000000000001, 0], [0.15, 0], [0.22499999999999998, 0], [0.3, 0], [0.37500000000000006, 0], [0.4500000000000001, 0]],
    ],
  ])("the default scales give %s the pitch and pause main gives it", async (_label, line, expected) => {
    expect(await tonesOf(line)).toEqual(expected);
  });

  test.each([
    ["*there*", "**there**"],
    ["/there/", "//there//"],
    ["_there_", "__there__"],
    ["<b=1>there</b>", "<b=2>there</b>"],
    ["<i=1>there</i>", "<i=2>there</i>"],
    ["<u=1>there</u>", "<u=2>there</u>"],
  ])("%s at twice the strength, %s, stresses twice as high and pauses twice as long", async (once, twice) => {
    const single = await stressOf(`Hello ${once} my friend`);
    const double = await stressOf(`Hello ${twice} my friend`);
    expect(single.pitch).toBeGreaterThan(0);
    expect(single.pause).toBeGreaterThan(LETTER_PAUSE);
    expect(double.pitch).toBeCloseTo(single.pitch * 2, 9);
    expect(double.pause).toBeCloseTo(single.pause * 2, 9);
  });

  test.each([
    ["bold", ["*there*", "<b=2>there</b>"]],
    ["italic", ["/there/", "<i=2>there</i>"]],
    ["underline", ["_there_", "<u=2>there</u>"]],
    ["strikethrough", ["-there-", "<s>there</s>"]],
    ["yelled", ["THERE"]],
  ])("zeroing the %s scales in the base typewriter leaves only the look", async (mark, words) => {
    const prelude = typewriter({
      strikethrough_pitch_scale: 0.5,
      strikethrough_pause_scale: 10,
      yelled_pause_scale: 10,
      [`${mark}_pitch_scale`]: 0,
      [`${mark}_pause_scale`]: 0,
    });
    const plain = await tonesOf(PLAIN, prelude);
    for (const word of words) {
      expect(await tonesOf(`Hello ${word} my friend`, prelude)).toEqual(plain);
    }
  });

  test("zeroing lilt_pause_scale in the base typewriter drops the pause after a ~ run", async () => {
    const line = "Hello~ there my friend";
    const lilted = await tonesOf(line);
    const flat = await tonesOf(line, typewriter({ lilt_pause_scale: 0 }));
    expect(flat.map(([, bend]) => bend)).toEqual(lilted.map(([, bend]) => bend));
    expect(lilted.at(-1)![0] - flat.at(-1)![0]).toBeCloseTo(LETTER_PAUSE * 9, 9);
  });

  test("a scale set in the base typewriter reaches every builtin variant typewriter", async () => {
    let context: any;
    const h = createHarness(
      `${MIA}${typewriter({ bold_pitch_scale: 0, italic_pause_scale: 7 })}\n\nscene start\n  MIA:\n    Hi.\nend\n`,
      0,
      { beforeConnect: (game) => (context = game.context) },
    );
    await h.ready;
    const variants = [
      "title",
      "heading",
      "transitional",
      "dialogue",
      "action",
      "character_name",
      "character_parenthetical",
      "portrait",
    ];
    for (const name of variants) {
      expect(context.typewriter[name], name).toMatchObject({
        bold_pitch_scale: 0,
        bold_pause_scale: 10,
        italic_pause_scale: 7,
      });
    }
  });

  test.each([["-there-"], ["<s>there</s>"]])(
    "non-zero strikethrough scales stress %s",
    async (word) => {
      const prelude = typewriter({
        strikethrough_pitch_scale: 0.5,
        strikethrough_pause_scale: 10,
      });
      const stress = await stressOf(`Hello ${word} my friend`, prelude);
      expect(stress.pitch).toBeCloseTo(0.5, 9);
      expect(stress.pause).toBeCloseTo(LETTER_PAUSE * 10, 9);
    },
  );

  test.each([
    ["-there-", "--there--"],
    ["<s>there</s>", "<s=2>there</s>"],
  ])("struck at twice the strength, %s then %s, stresses twice as high and pauses twice as long", async (once, twice) => {
    const prelude = typewriter({
      strikethrough_pitch_scale: 0.5,
      strikethrough_pause_scale: 10,
    });
    const single = await stressOf(`Hello ${once} my friend`, prelude);
    const double = await stressOf(`Hello ${twice} my friend`, prelude);
    expect(single.pitch).toBeCloseTo(0.5, 9);
    expect(double.pitch).toBeCloseTo(1, 9);
    expect(double.pause).toBeCloseTo(single.pause * 2, 9);
  });

  test("a non-zero yelled_pause_scale pauses after a word in capitals", async () => {
    const stress = await stressOf(
      "Hello THERE my friend",
      typewriter({ yelled_pause_scale: 10 }),
    );
    expect(stress.pitch).toBeCloseTo(0.5, 9);
    expect(stress.pause).toBeCloseTo(LETTER_PAUSE * 10, 9);
  });

  test("the pause after marks that end together is the largest strength times pause scale", async () => {
    const prelude = typewriter({ bold_pause_scale: 4, italic_pause_scale: 3 });
    const stress = await stressOf("Hello */there/* my friend", prelude);
    expect(stress.pause).toBeCloseTo(LETTER_PAUSE * 4, 9);
    const stronger = await stressOf("Hello *///there///* my friend", prelude);
    expect(stronger.pause).toBeCloseTo(LETTER_PAUSE * 9, 9);
  });

  test("the pitch stress of marks on one word adds up", async () => {
    const stress = await stressOf("Hello */there/* my friend");
    expect(stress.pitch).toBeCloseTo(1.5, 9);
  });
});
