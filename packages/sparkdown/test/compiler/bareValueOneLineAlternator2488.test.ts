import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { getParser } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const SET = "LuauSparkdownConditionalAlternatorBlock";

const scene = (...lines: string[]) => ["scene start", '  local mood = "happy"', "  local n = 2", '  local player = { mood = "happy" }', ...lines.map((line) => `  ${line}`), "  After.", "end", ""].join("\n");

const sets = (text: string) => {
  const found: string[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: ({ name, from, to }) => {
        if (name === SET) found.push(text.slice(from, to).trim());
      },
    });
  return found;
};

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, warnings: ctx.warningMessages, out: ctx.story.ContinueMaximally() };
};

describe("a match or plural over lines whose value is bare", () => {
  test.for<string[]>([
    ["match mood", "| happy => A.", "| other => B.", "end"],
    ["match(mood)", "| happy => A.", "| other => B.", "end"],
    ["plural n", "| one => A.", "| other => B.", "end"],
    ['match mood .. ""', "| happy => A.", "| other => B.", "end"],
  ])("a multi-line set opened by `%s` holds the lines below it", (lines, context) => {
    expect(sets(scene(...lines))).toEqual([lines.join("\n  ")]);
    expect(play(scene(...lines), context)).toEqual({ errors: [], warnings: [], out: lines[0]!.startsWith("plural") ? "B.\nAfter.\n" : "A.\nAfter.\n" });
  });

  test.for<[string]>([
    ["match [[a | b]]"],
    ["match [=[a | b]=]"],
    ["match [====[a ]=====] | b]====]"],
    ["match mood -- a | b"],
    ["match mood --[[ a | b ]]"],
    ["plural n -- a | b"],
    ["match `outer {`a | b`}`"],
    [`match "{'a" | b'}"`],
    [`match "{1 --[[ " | hidden ]]}"`],
    ["match 'a | b'"],
  ])("a multi-line set whose head `%s` holds a bar in a string or comment holds the lines below it", ([head], context) => {
    const lines = [head, "| other => B.", "end"];
    expect(sets(scene(...lines))).toEqual([lines.join("\n  ")]);
    expect(play(scene(...lines), context)).toEqual({ errors: [], warnings: [], out: "B.\nAfter.\n" });
  });

  test("the editor and the tree give a bare-value line the same scopes", async () => {
    const text = scene("match mood", "| happy => A.", "| other => B.", "end", "cycle", "| plural n", "  | one => A.", "  | other => B.", "  end", "| C.", "end", "plural 1", "| one => A.", "| other => B.", "end");
    const result = await compareEnginesFull(text);
    expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
  });
});
