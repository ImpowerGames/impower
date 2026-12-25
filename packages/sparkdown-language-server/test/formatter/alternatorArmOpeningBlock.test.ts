import { continueBeats, makeRuntimeStoryFromSource } from "@impower/sparkdown/test/runtime/runtimeTestHarness";
import { describe, expect, test, vi } from "vitest";
import { formatSource } from "./formatSource";

vi.setConfig({ testTimeout: 60_000 });

type Beat = [text: string, routing: string | null];

const play = (source: string) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source);
  expect(errorMessages).toEqual([]);
  const beats = continueBeats(story)
    .map(({ text, routing }): Beat => [text.trimEnd(), routing])
    .filter(([text]) => text !== "");
  return { beats, options: story.currentChoices.map((choice) => choice.text) };
};

const script = (levels: number, lines: [level: number, line: string][]) =>
  ["store gold = 5", "", ...lines.map(([level, line]) => " ".repeat(level * levels) + line), ""].join("\n");

const scene = (levels: number, opener: string, block: string[], after: [level: number, line: string][]) =>
  script(levels, [
    [0, "scene start"],
    [1, "cycle"],
    [2, `| ${opener}`],
    ...block.map((line): [number, string] => [4, line]),
    ...after.map(([level, line]): [number, string] => [2 + level, line]),
    [2, "| Other."],
    [1, "end"],
    [0, "end"],
    [0, ""],
    [0, "scene hall"],
    [1, "The hall."],
    [0, "end"],
  ]);

const LEVELS = [2, 4];

const expectSamePlay = (
  written: (levels: number) => string,
  formatted: (levels: number) => string,
  expected: { beats: Beat[]; options: string[] },
) => {
  for (const tabSize of LEVELS) {
    const result = formatted(tabSize);
    for (const levels of LEVELS) {
      const source = written(levels);
      expect(play(source)).toEqual(expected);
      expect(formatSource(source, { tabSize })).toBe(result);
    }
    expect(formatSource(result, { tabSize })).toBe(result);
    expect(play(result)).toEqual(expected);
  }
};

describe("formatting the lines after a block that opens on the `|` line", () => {
  const welcome: Beat = ["Welcome.", "dialogue:GUIDE"];

  test.each<[string, [number, string][], Beat[], string[]]>([
    ["narration", [[0, "Narration."]], [["Narration.", "action:"]], []],
    ["a second cue", [[0, "BOB:"], [1, "Hi."]], [["Hi.", "dialogue:BOB"]], []],
    ["a cue with its text on the same line", [[0, "BOB: Hi."]], [["Hi.", "dialogue:BOB"]], []],
    ["an `if`", [[0, "if gold > 1 then"], [1, "Rich."], [0, "end"]], [["Rich.", "action:"]], []],
    ["a `choose`", [[0, "choose"], [1, "* Stay"], [1, "* Leave"], [0, "end"]], [], ["Stay", "Leave"]],
    ["another alternator", [[0, "queue"], [1, "| First."], [1, "| Second."], [0, "end"]], [["First.", "action:"]], []],
    ["a `&` line", [[0, "& gold = 9"], [0, "You have {gold}."]], [["You have 9.", "action:"]], []],
    ["an arrow", [[0, "-> hall"]], [["The hall.", "action:"]], []],
  ])("leaves %s after dialogue at the level of the `|`", (_name, after, beats, options) => {
    const source = (levels: number) => scene(levels, "GUIDE:", ["Welcome."], after);
    expectSamePlay(source, source, { beats: [welcome, ...beats], options });
  });

  test.each<[string, string]>([
    ["a title", "^:"],
    ["a heading", "$:"],
    ["a transitional", "%:"],
    ["a write", "@hud:"],
    ["an action", ":"],
  ])("leaves narration after %s block at the level of the `|`", (_name, opener) => {
    const source = (levels: number) => scene(levels, opener, ["Welcome."], [[0, "Narration."]]);
    const { beats } = play(source(2));
    expect(beats.map(([text]) => text)).toEqual(["Welcome.", "Narration."]);
    expectSamePlay(source, source, { beats, options: [] });
  });

  test("leaves an option after dialogue at the level of the `|`", () => {
    const source = (levels: number) =>
      script(levels, [
        [0, "scene start"],
        [1, "choose"],
        [2, "cycle"],
        [3, "| GUIDE:"],
        [5, "Welcome."],
        [3, "* Buy a horse"],
        [4, "It neighs."],
        [3, "| * Buy a mule"],
        [2, "end"],
        [2, "* Leave"],
        [1, "end"],
        [0, "end"],
      ]);
    expectSamePlay(source, source, { beats: [welcome], options: ["Buy a horse", "Leave"] });
  });
});

describe("formatting the lines after a cue that opens no block on the `|` line", () => {
  test("puts them one level deeper than the `|` after a cue with its text on the `|` line", () => {
    const at = (level: number) => (levels: number) => scene(levels, "GUIDE: Welcome.", [], [[level, "Narration."]]);
    const expected = { beats: [["Welcome.", "dialogue:GUIDE"], ["Narration.", "action:"]] as Beat[], options: [] };
    expectSamePlay(at(0), at(1), expected);
  });

  test("puts them one level deeper than the `|` after a cue on a line of its own", () => {
    const at = (level: number) => (levels: number) =>
      scene(levels, "One.", [], [[level, "GUIDE:"], [level + 1, "Welcome."], [level, "Narration."]]);
    const expected = {
      beats: [["One.", "action:"], ["Welcome.", "dialogue:GUIDE"], ["Narration.", "action:"]] as Beat[],
      options: [],
    };
    expectSamePlay(at(0), at(1), expected);
  });
});
