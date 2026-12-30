import { describe, expect, test } from "vitest";
import type { StoryPart } from "../../src/display/storyParts";
import type { VmOptions } from "../../src/vm";
import type { RecordOf, StopRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import type { RecordingContext } from "../corpus/recordedStory";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { lines, memoryStory, run } from "./memoryRecordingHarness";

const partsOf = (stop: StopRecord): StoryPart[] => {
  if (stop.kind !== "beat") {
    throw new Error(`The run stopped with ${stop.kind}, and a beat was expected.`);
  }
  return stop.beat.parts as unknown as StoryPart[];
};

const text = (value: string): StoryPart => ({ kind: "text", text: value });

const scene = (...rows: string[]): string => lines("scene start", ...rows.map((row) => `  ${row}`), "end");

const ends = (story: CorpusStory): void => {
  expect(run(story).stop).toMatchObject({ kind: "ended", ending: "out", last: null });
};

const beatsOf = (source: string, context: RecordingContext, options?: VmOptions): StoryPart[][] => {
  const story = memoryStory(source, context, options);
  const beats: StoryPart[][] = [];
  for (;;) {
    const { stop, diagnostics } = run(story);
    expect(diagnostics).toEqual([]);
    if (stop.kind !== "beat") {
      expect(stop).toMatchObject({ kind: "ended", ending: "out", last: null });
      return beats;
    }
    beats.push(partsOf(stop));
  }
};

describe("what a printed call shows (I-3038)", () => {
  test("a call that returned its own empty varargs shows nil and one that returned nothing shows no text", (context) => {
    const source = lines(
      "function pass(...)",
      "  return ...",
      "end",
      "",
      "function nothing()",
      "end",
      "",
      "scene start",
      "  Passed {pass()}.",
      "  Nothing {nothing()}.",
      "  Given {pass(1, 2)}.",
      "end",
    );

    expect(beatsOf(source, context)).toEqual([
      [text("Passed nil.\n")],
      [text("Nothing .\n")],
      [text("Given 1.\n")],
    ]);
  });

  test("a line that a function shows joins the line that calls it and is a line of its own elsewhere", (context) => {
    const source = lines(
      "function aside()",
      '  display({ text = " Aside. " })',
      "  return 2",
      "end",
      "",
      "scene start",
      "  Before {aside()} after.",
      "  & aside()",
      "  Next.",
      "end",
    );

    expect(beatsOf(source, context)).toEqual([
      [text("Before Aside. 2 after.\n")],
      [text("Aside.\n")],
      [text("Next.\n")],
    ]);
  });

  test("what a metamethod shows and what a function that pcall calls shows is dropped", (context) => {
    const source = lines(
      "function shows()",
      '  display({ text = "Aside." })',
      "  return 2",
      "end",
      "",
      "store box = setmetatable({}, { __add = shows })",
      "",
      "scene start",
      "  Before {box + 1} after.",
      "  & pcall(shows)",
      "  Next.",
      "end",
    );

    expect(beatsOf(source, context)).toEqual([[text("Before 2 after.\n")], [text("Next.\n")]]);
  });
});

describe("the text of a printed value (I-3038)", () => {
  test("a number shows as Luau writes it and a string as it is written", (context) => {
    const source = lines(
      "store third = 1 / 3",
      "store big = 2 ^ 70",
      "store none = 0 / 0",
      "store most = 1 / 0",
      "store least = -1 / 0",
      "store zero = -0",
      'store marks = "*a* <b> c\\\\d"',
      "",
      "scene start",
      "  {third} {big}",
      "  {none} {most} {least} {zero}",
      "  {marks} {true} {nil}",
      "end",
    );

    expect(beatsOf(source, context)).toEqual([
      [text("0.3333333333333333 1.1805916207174113e+21\n")],
      [text("nan inf -inf -0\n")],
      [text("*a* <b> c\\d true nil\n")],
    ]);
  });

  test("a function shows as its name and one with no name as anonymous", (context) => {
    const source = lines(
      "function named()",
      "  return 1",
      "end",
      "",
      "function made()",
      "  return function() return 1 end",
      "end",
      "",
      "scene start",
      "  {named} and {made()}.",
      "end",
    );

    expect(beatsOf(source, context)).toEqual([[text("function: named and function: made.<anonymous>.\n")]]);
  });
});

describe("story text under the operators that take it (I-3038)", () => {
  test("the concatenation of story text keeps its parts and shows a string and a number as written", (context) => {
    const source = lines(
      "store name = @`*Ace*`",
      'store after = name .. " & <b> " .. 2',
      "store before = 1 .. name",
      "store both = name .. @`!`",
      "",
      "scene start",
      "  {after}",
      "  {before}",
      "  {both}",
      "end",
    );

    const [after, before, both] = beatsOf(source, context);

    expect(after!.at(0)).toMatchObject({ kind: "tag" });
    expect(after!.slice(1)).toEqual([text("Ace"), { kind: "tag", tag: { name: "b", closes: true } }, text(" & <b> 2\n")]);
    expect(before!.at(0)).toEqual(text("1"));
    expect(both!.at(-1)).toEqual(text("!\n"));
  });

  test("story text equals story text that shows the same and nothing else", (context) => {
    const source = lines(
      "store plain = @`a`",
      "",
      "scene start",
      "  {plain == @`a`} {plain ~= @`a`}",
      "  {plain == @`*a*`} {plain ~= @`*a*`}",
      '  {plain == "a"} {plain ~= "a"}',
      '  {@`\\*a` == (@`` .. "*a")} {@`\\*a` ~= (@`` .. "*a")}',
      "end",
    );

    expect(beatsOf(source, context)).toEqual([
      [text("true false\n")],
      [text("false true\n")],
      [text("false true\n")],
      [text("true false\n")],
    ]);
  });

  test("the length of story text is the bytes of the text it shows", (context) => {
    const source = lines("store wide = @`*héllo* \u{1F600}`", "", "scene start", "  {#wide} {#@``}", "end");

    expect(beatsOf(source, context)).toEqual([[text(OVER_TYPESCRIPT_VM ? "8 0\n" : "11 0\n")]]);
  });
});

describe("the parts of a line (I-3038)", () => {
  test("raw text, tags and a directive are parts of their own among the text", (context) => {
    const source = scene("Say *it* `*so*` [[show backdrop park]] now.");

    const [parts] = beatsOf(source, context);

    expect(parts!.map((part) => part.kind)).toEqual(["text", "tag", "text", "tag", "text", "raw", "text", "directive", "text"]);
  });

  test("a parenthetical that prints a value holds the value among its own parts", (context) => {
    const source = lines(
      'store mood = "*very*  sad"',
      "",
      "scene start",
      "  ALICE: (quietly,  {mood}) Hi  there.",
      "end",
    );

    const [parts] = beatsOf(source, context);

    expect(parts!.at(0)).toMatchObject({
      kind: "directive",
      directive: { kind: "text", inline: true, text: [text("quietly, *very* sad")] },
    });
    expect(parts!.at(-1)).toMatchObject({ kind: "text", text: expect.stringContaining("Hi there.") });
  });

  test("a story text value printed in a line brings its parts and one inside another too", (context) => {
    const source = lines(
      "store inner = @`*b*`",
      "store outer = @`a {inner} c`",
      "",
      "scene start",
      "  Say {outer}.",
      "end",
    );

    const [parts] = beatsOf(source, context);

    expect(parts!.filter((part) => part.kind === "tag")).toHaveLength(2);
  });

  test("a line's tags are read as its text is and are none of its parts", (context) => {
    const source = lines('store kind = "  loud "', "", "scene start", "  Hi. # one  two # {kind}", "end");
    const story = memoryStory(source, context);

    expect(run(story).stop).toMatchObject({
      kind: "beat",
      beat: { parts: [text("Hi.\n")], tags: ["one two", "loud"] },
    });
    ends(story);
  });
});

describe("the options a VM is made with (I-3038)", () => {
  const SPACED = lines(
    'store name = "Bo\\\\b"',
    "",
    "scene start",
    "  A  wide \\*gap\\*  for {name} # a  \\* tag",
    "end",
  );

  const shown = (context: RecordingContext, options: VmOptions): { parts: StoryPart[]; tags: readonly string[] } => {
    const story = memoryStory(SPACED, context, options);
    const { stop } = run(story);
    const parts = partsOf(stop);
    ends(story);
    return { parts, tags: stop.kind === "beat" ? stop.beat.tags : [] };
  };

  test("escapes are read and space is collapsed where both are asked for", (context) => {
    expect(shown(context, { processEscapes: true, collapseWhitespace: true })).toEqual({
      parts: [text("A wide *gap* for Bo\\b\n")],
      tags: ["a * tag"],
    });
  });

  test("escapes stay as written where processEscapes is off", (context) => {
    expect(shown(context, { processEscapes: false })).toEqual({
      parts: [text("A wide \\*gap\\* for Bo\\\\b\n")],
      tags: ["a \\* tag"],
    });
  });

  test("space stays as written where collapseWhitespace is off", (context) => {
    const { parts, tags } = shown(context, { collapseWhitespace: false });

    expect(parts).toEqual([text("A  wide *gap*  for Bo\\b\n")]);
    expect(tags).toEqual(["a  * tag"]);
  });

  test("a line stays as written where both are off", (context) => {
    const { parts, tags } = shown(context, { processEscapes: false, collapseWhitespace: false });

    expect(parts).toEqual([text("A  wide \\*gap\\*  for Bo\\\\b\n")]);
    expect(tags).toEqual(["a  \\* tag"]);
  });
});

describe("the addresses of a beat (I-3038)", () => {
  const recorded = (story: CorpusStory): RecordOf<"run"> =>
    story.perform({ op: "run", options: { recordBeatAddresses: true } });

  const linesOf = (record: RecordOf<"run">): number[] => [
    ...new Set(record.beatAddresses!.map((position) => Number(position.split(":")[1]))),
  ];

  const recordedLines = (source: string, context: RecordingContext): number[][] => {
    const story = memoryStory(source, context);
    const runs: number[][] = [];
    for (;;) {
      const record = recorded(story);
      runs.push(linesOf(record));
      if (record.stop.kind === "ended") {
        return runs;
      }
    }
  };

  test("a beat lists what ran since the beat before it", (context) => {
    const source = lines("store n = 0", "", "scene start", "  One.", "  & n = 1", "  Two {n}.", "end");

    expect(recordedLines(source, context)).toEqual([[4], [5, 6], [7]]);
  });

  test("what runs between a line that offers its end and the line that joins it belongs to their beat", (context) => {
    const source = lines("store n = 0", "", "scene start", "  One ..", "  & n = 1", "  .. two {n}.", "  Three.", "end");

    expect(recordedLines(source, context)).toEqual([[4, 5, 6], [7], [8]]);
  });

  test("what runs after a line that offers its end belongs to the next beat where no line joins it", (context) => {
    const source = lines("store n = 0", "", "scene start", "  One ..", "  & n = 1", "  Two {n}.", "end");

    expect(recordedLines(source, context)).toEqual([[4], [5, 6], [7]]);
  });

  test("what a function runs that is called while a line's end waits is held with the call", (context) => {
    const source = lines(
      "function double(n)",
      "  return n + n",
      "end",
      "",
      "scene start",
      "  One ..",
      "  & local two = double(1)",
      "  Two {two}.",
      "end",
    );

    expect(recordedLines(source, context)).toEqual([[6], [7, 1, 2, 8], [9]]);
  });

  test("a run that asks for the addresses after one that did not lists the ones that were held", (context) => {
    const source = lines("store n = 0", "", "scene start", "  One ..", "  & n = 1", "  Two {n}.", "end");
    const story = memoryStory(source, context);

    expect(partsOf(run(story).stop)).toEqual([text("One\n")]);
    expect(linesOf(recorded(story))).toEqual([5, 6]);
    ends(story);
  });

  test("a line that a limit pauses goes on listing its addresses", (context) => {
    const story = memoryStory(scene("One.", "Two."), context);

    const paused = story.perform({ op: "run", options: { steps: 3, recordBeatAddresses: true } });
    expect(paused.stop).toEqual({ kind: "stepLimit" });
    expect(paused.beatAddresses).toHaveLength(3);
    const rest = recorded(story);
    expect(partsOf(rest.stop)).toEqual([text("One.\n")]);
    expect(linesOf(rest)).toEqual([2]);
  });
});

describe("output a call from outside leaves alone (I-3038)", () => {
  test("a call between two lines shows nothing and the line kept for the next run stays", (context) => {
    const source = lines(
      "function shows()",
      "  display({ text = @`Aside`, glue = true })",
      "  display({ text = @`Told` })",
      "  return 7",
      "end",
      "",
      "scene start",
      "  One ..",
      "  Two.",
      "end",
    );
    const story = memoryStory(source, context);

    expect(partsOf(run(story).stop)).toEqual([text("One\n")]);
    expect(story.perform({ op: "call", name: "shows", args: [] })).toMatchObject({ ok: true, values: [7], diagnostics: [] });
    expect(partsOf(run(story).stop)).toEqual([text("Two.\n")]);
    ends(story);
  });
});
