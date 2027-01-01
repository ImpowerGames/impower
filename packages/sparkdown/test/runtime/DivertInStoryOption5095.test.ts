import { describe, expect, test } from "vitest";
import { compileScript, errorsOf, recordedScript, storyBeats, type RecordingContext } from "../program/programHarness";

const SCENES = [
  "scene away",
  "  Away.",
  "  Far.",
  "  Further.",
  "end",
  "scene tunnel",
  "  In tunnel.",
  "  Still in tunnel.",
  "  ->->",
  "end",
  "scene silent",
  "  & local quiet = 1",
  "  ->->",
  "end",
  "scene passed(word)",
  "  Passed {word}.",
  "  Far.",
  "end",
  "",
];

const play = (context: RecordingContext, lines: readonly string[]) => {
  const text = ["scene start", ...lines.map((line) => `  ${line}`), "  After.", "end", ...SCENES].join("\n");
  expect(errorsOf(compileScript(text).program)).toEqual([]);
  const { beats, errors } = storyBeats(recordedScript(text, context));
  expect(errors).toEqual([]);
  return beats;
};

const texts = (context: RecordingContext, ...lines: string[]) => play(context, lines).map(({ text }) => text.trimEnd());

const REACHED = ["Far.", "Further."];

describe("the words of an option before its divert", () => {
  test.for([
    ["an ordinary line", "Line a -> away", "Line a Away."],
    ["a glued cycle", "Line .. cycle | a -> away | b .. rest", "Line a Away."],
    ["a glued match", "Line .. match(1) | 1 => a -> away | other => b .. rest", "Line a Away."],
    ["a value before the divert", "Line .. cycle | {1 + 1} -> away | b .. rest", "Line 2 Away."],
    ["several spaces and no words", "Line .. cycle |   -> away | b .. rest", "Line Away."],
  ] as const)("%s keeps the space", ([, line, joined], context) => {
    expect(texts(context, line)[0]).toBe(joined);
  });

  test("an option over several lines keeps the space", (context) => {
    expect(texts(context, "cycle", "| a -> away", "| b", "end")[0]).toBe("a Away.");
  });

  test("an option that returns from a tunnel keeps the space", (context) => {
    const text = ["scene start", "  -> visit ->", "  After.", "end", "scene visit", "  Line .. cycle | a ->-> | b .. rest", "end", ""].join("\n");
    expect(storyBeats(recordedScript(text, context)).beats.map((beat) => beat.text)).toEqual(["Line a After.\n"]);
  });
});

describe("the lines after an option's divert inside a line", () => {
  test.for([
    ["an ordinary line", "Line -> away", ["Line Away.", ...REACHED]],
    ["a glued cycle", "Line .. cycle | -> away | b .. rest", ["Line Away.", ...REACHED]],
    ["a glued match", "Line .. match(1) | 1 => -> away | other => b .. rest", ["Line Away.", ...REACHED]],
    ["a cycle in braces", 'Line {cycle | -> away | "b" end} rest', ["Line Away.", ...REACHED]],
    ["a match in braces", 'Line {match 1 | 1 => -> away | other => "b" end} rest', ["Line Away.", ...REACHED]],
    ["a cycle in braces alone on its line", '{cycle | -> away | "b" end}', ["Away.", ...REACHED]],
    ["a set inside an option", 'Line .. cycle | a {cycle | -> away | "x" end} c | b .. rest', ["Line a Away.", ...REACHED]],
    ["a set in braces in a parenthetical", 'Line (hi {cycle | -> away | "b" end} x) y', ["Line (hi)Away.", ...REACHED]],
    ["a target with a parameter", "Line .. cycle | a -> passed(3) | b .. rest", ["Line a Passed 3.", "Far."]],
    ["a line with a break after the set", "One > Line .. cycle | a -> away | b .. rest > Two", ["One", "Line a Away.", ...REACHED]],
    ["a chain of a tunnel and a scene", "Line .. cycle | a -> tunnel -> away | b .. rest", ["Line a In tunnel.", "Still in tunnel.", "Away.", ...REACHED]],
  ] as const)("%s plays each as a beat of its own", ([, line, expected], context) => {
    expect(texts(context, line)).toEqual(expected);
  });

  test("the option played next shows the whole line", (context) => {
    expect(texts(context, "for i = 1, 2 do", "Line .. cycle | a | b -> away .. rest", "end")).toEqual(["Line a rest", "Line b Away.", ...REACHED]);
  });

  test("a tunnel returns to the rest of the line", (context) => {
    expect(texts(context, "Line .. cycle | a -> tunnel -> | b .. rest")).toEqual(["Line a In tunnel.", "Still in tunnel.", "rest", "After."]);
  });

  test("a tunnel that shows nothing leaves the line in one beat", (context) => {
    expect(texts(context, "Line .. cycle | a -> silent -> | b .. rest")).toEqual(["Line a rest", "After."]);
  });

  test("the words before the divert are shown with the line's speaker and tags", (context) => {
    const [first] = play(context, ["BUNNY: Line .. cycle | a -> away # option | b .. rest # line"]);
    expect(first!.tags).toEqual(["option", "line"]);
    expect(first!.tables).toEqual([
      [
        ["target", "dialogue"],
        ["cue", [["name", [{ kind: "text", text: "BUNNY" }]]]],
        ["text", [{ kind: "text", text: "Line a " }]],
        ["tags", [["1", "line"]]],
        ["open", true],
      ],
      [
        ["target", "action"],
        ["text", [{ kind: "text", text: "Away." }]],
      ],
    ]);
  });
});
