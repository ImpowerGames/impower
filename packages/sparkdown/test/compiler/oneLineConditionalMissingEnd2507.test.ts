import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";

const SEQUENTIAL_MESSAGE =
  "This one-line alternator is missing its closing `end` keyword. Without it, the lines below it are read as part of this one-line alternator, up to the next `scene`, `branch` or the end of the file.";
const missingEnd = (keyword: string) =>
  `This one-line \`${keyword}\` is missing its closing \`end\` keyword at the end of its line.`;

const scene = (...lines: string[]) =>
  ["scene start", '  local mood = "happy"', ...lines.map((line) => `  ${line}`), "  After.", "end", ""].join("\n");

const run = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { diagnostics: [...ctx.errorMessages, ...ctx.warningMessages], out: ctx.story.ContinueMaximally() };
};

describe("a one-line match or plural missing its closing end", () => {
  test.for<[string, string, string]>([
    ["match(mood) | happy => A. | other => B.", "match", "A.\nAfter.\n"],
    ["match mood | happy => A. | other => B.", "match", "A.\nAfter.\n"],
    ["match(mood) | sad => A. | happy => B.", "match", "B.\nAfter.\n"],
    ["plural(2) | one => A. | other => B.", "plural", "B.\nAfter.\n"],
  ])("`%s` reports its missing end and still plays the line below", ([line, keyword, out], context) => {
    expect(run(scene(line), context)).toEqual({ diagnostics: [missingEnd(keyword)], out });
  });

  test("a one-line queue keeps its own message", (context) => {
    expect(run(scene("queue | A. | B."), context).diagnostics[0]).toBe(SEQUENTIAL_MESSAGE);
  });

  test("a head line whose arms continue below reports its missing end before the stray lines", (context) => {
    expect(run(scene("match(mood) | happy => A.", "| other => B.", "end"), context).diagnostics).toEqual([
      missingEnd("match"),
      "statement must be inside a scene or branch; the top level holds declarations only",
      "Expected <eof>, got 'end'",
    ]);
  });

  test.for([
    ["match(mood) | happy => A. | other => B. end"],
    ["plural(2) | one => A. | other => B. end"],
    ["match(mood)", "| happy => A.", "| other => B.", "end"],
    ["cycle | match(mood) | happy => A. | other => B. end | C. end"],
  ])("`%s` reports nothing", (lines, context) => {
    expect(run(scene(...lines), context).diagnostics).toEqual([]);
  });
});
