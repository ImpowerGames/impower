import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { isOneLineStorySet } from "../../src/compiler/syntax/alternators";
import { getParser } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const SINGLE = "one-line set";
const MULTI = "multi-line set";
const SEQUENTIAL = "LuauSparkdownSingleLineSequentialAlternatorBlock";
const CONDITIONAL = new Set(["LuauSparkdownConditionalAlternatorBlock", "LuauSparkdownSingleLineConditionalAlternatorBlock"]);

const scene = (...lines: string[]) => ["scene start", '  local mood = "happy"', "  local n = 2", '  local player = { mood = "happy" }', ...lines.map((line) => `  ${line}`), "  After.", "end", ""].join("\n");

const blocks = (text: string) => {
  const found: { name: string; text: string; parent: string }[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: (ref) => {
        if (/Alternator(Block|Arm)$|^ImplicitAction$/.test(ref.name)) {
          const name = CONDITIONAL.has(ref.name) ? (isOneLineStorySet(ref.node) ? SINGLE : MULTI) : ref.name;
          let outer = ref.node.parent;
          while (outer && !/Alternator(Block|Arm)$/.test(outer.name)) outer = outer.parent;
          const parent = outer && CONDITIONAL.has(outer.name) ? (isOneLineStorySet(outer) ? SINGLE : MULTI) : (outer?.name ?? "");
          found.push({ name, text: text.slice(ref.from, ref.to).trim(), parent });
        }
      },
    });
  return found;
};

const storyTextHoldingBars = (text: string) =>
  blocks(text)
    .filter((node) => node.name === "ImplicitAction" && /[|]|\bend\b/.test(node.text))
    .map((node) => node.text);

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, warnings: ctx.warningMessages, out: ctx.story.ContinueMaximally() };
};

describe("a one-line match or plural whose value is a name or a number", () => {
  test.each([
    ["match mood | happy => A. | other => B. end", "match(mood) | happy => A. | other => B. end"],
    ["plural n | one => A. | other => B. end", "plural(n) | one => A. | other => B. end"],
    ["match mood|happy=>A.|other=>B. end", "match(mood)|happy=>A.|other=>B. end"],
    ["match player.mood | happy => A. | other => B. end", "match(player.mood) | happy => A. | other => B. end"],
    ["plural 1 | one => A. | other => B. end", "plural(1) | one => A. | other => B. end"],
    ["plural 0x1F | one => A. | other => B. end", "plural(0x1F) | one => A. | other => B. end"],
    ["plural 1.5e2 | one => A. | other => B. end", "plural(1.5e2) | one => A. | other => B. end"],
    ["plural .5 | one => A. | other => B. end", "plural(.5) | one => A. | other => B. end"],
    ["plural .5e1 | one => A. | other => B. end", "plural(.5e1) | one => A. | other => B. end"],
    ["plural -1 | one => A. | other => B. end", "plural(-1) | one => A. | other => B. end"],
    ["plural -.5 | one => A. | other => B. end", "plural(-.5) | one => A. | other => B. end"],
    ["plural 1. | one => A. | other => B. end", "plural(1.) | one => A. | other => B. end"],
    ["plural 0b101 | one => A. | other => B. end", "plural(0b101) | one => A. | other => B. end"],
    ["plural 1|one=>A.|other=>B. end", "plural(1)|one=>A.|other=>B. end"],
    ["match self | other => B. end", "match(self) | other => B. end"],
  ])("the grammar reads `%s` as a one-line set, as it reads `%s`", (bare, bracketed) => {
    const shape = (text: string) => blocks(scene(text)).map(({ name }) => name);
    expect(blocks(scene(bare))[0]).toMatchObject({ name: SINGLE, text: bare });
    expect(storyTextHoldingBars(scene(bare))).toEqual([]);
    expect(shape(bare)).toEqual(shape(bracketed));
  });

  test.for<[string, string]>([
    ["match mood | happy => A. | other => B. end", "A.\nAfter.\n"],
    ["match(mood) | happy => A. | other => B. end", "A.\nAfter.\n"],
    ["plural n | one => A. | other => B. end", "B.\nAfter.\n"],
    ["plural(n) | one => A. | other => B. end", "B.\nAfter.\n"],
    ["plural 1 | one => A. | other => B. end", "A.\nAfter.\n"],
    ["plural .5 | one => A. | other => B. end", "B.\nAfter.\n"],
    ["plural -1 | one => A. | other => B. end", "A.\nAfter.\n"],
    ['match("very happy") | other => She waits. end', "She waits.\nAfter.\n"],
  ])("the game plays `%s` as alternatives", ([line, out], context) => {
    expect(play(scene(line), context)).toEqual({ errors: [], warnings: [], out });
  });

  test.each([
    ["cycle | match mood | happy => A. | other => B. end | C. end", "match mood | happy => A. | other => B. end"],
    ["cycle | match(mood) | happy => A. | other => B. end | C. end", "match(mood) | happy => A. | other => B. end"],
    ["cycle | plural n | one => A. | other => B. end | C. end", "plural n | one => A. | other => B. end"],
  ])("`%s` nests its conditional set in the first option", (line, inner) => {
    const found = blocks(scene(line));
    expect(found[0]).toMatchObject({ name: SEQUENTIAL, text: line });
    expect(found).toContainEqual({ name: SINGLE, text: inner, parent: SEQUENTIAL });
    expect(storyTextHoldingBars(scene(line))).toEqual([]);
  });

  test("the game plays a nested bare-value set as it plays the bracketed one", (context) => {
    const loop = (line: string) => scene("for i = 1, 2 do", `  ${line}`, "end");
    const bare = play(loop("cycle | match mood | happy => A. | other => B. end | C. end"), context);
    const bracketed = play(loop("cycle | match(mood) | happy => A. | other => B. end | C. end"), context);
    expect(bare).toEqual({ errors: [], warnings: [], out: "A.\nC.\nAfter.\n" });
    expect(bare).toEqual(bracketed);
  });

  test.for<string[]>([
    ["match mood", "| happy => A.", "| other => B.", "end"],
    ["match(mood)", "| happy => A.", "| other => B.", "end"],
    ["plural n", "| one => A.", "| other => B.", "end"],
    ['match mood .. ""', "| happy => A.", "| other => B.", "end"],
  ])("a multi-line set opened by `%s` stays a multi-line set", (lines, context) => {
    const found = blocks(scene(...lines));
    expect(found[0]).toMatchObject({ name: MULTI, text: lines.join("\n  ") });
    expect(found.map(({ name }) => name)).not.toContain(SINGLE);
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
  ])("a multi-line set whose head `%s` holds a bar in a string or comment stays a multi-line set", ([head], context) => {
    const lines = [head, "| other => B.", "end"];
    const found = blocks(scene(...lines));
    expect(found[0]).toMatchObject({ name: MULTI, text: lines.join("\n  ") });
    expect(found.map(({ name }) => name)).not.toContain(SINGLE);
    expect(play(scene(...lines), context)).toEqual({ errors: [], warnings: [], out: "B.\nAfter.\n" });
  });

  test("a bracketed value holding a closed block comment opens a one-line set, as without this change", (context) => {
    const line = 'match("happy" --[[ note | hidden ]]) | happy => A. | other => B. end';
    expect(blocks(scene(line))[0]).toMatchObject({ name: SINGLE, text: line });
    expect(play(scene(line), context)).toEqual({ errors: [], warnings: [], out: "A.\nAfter.\n" });
  });

  test.for<[string[], string[]]>([
    [["match mood | happy => A.", "| other => B.", "end"], ["match(mood) | happy => A.", "| other => B.", "end"]],
    [["plural n | one => A.", "| other => B.", "end"], ["plural(n) | one => A.", "| other => B.", "end"]],
    [["match mood | happy => cycle | A. | B. end", "| other => C.", "end"], ["match(mood) | happy => cycle | A. | B. end", "| other => C.", "end"]],
  ])("a head line `%s` whose arms continue below reads as its bracketed spelling does, with errors shown", ([bare, bracketed], context) => {
    const shape = (lines: string[]) => blocks(scene(...lines)).map(({ name }) => name);
    expect(blocks(scene(...bare))[0]).toMatchObject({ name: SINGLE, text: bare[0] });
    expect(shape(bare)).toEqual(shape(bracketed));
    const bareRun = play(scene(...bare), context);
    expect(bareRun.errors).toEqual(play(scene(...bracketed), context).errors);
    expect(bareRun.errors).toEqual([
      `This one-line \`${bare[0]!.split(" ")[0]}\` is missing its closing \`end\` keyword at the end of its line.`,
      "statement must be inside a scene or branch; the top level holds declarations only",
      "Expected <eof>, got 'end'",
    ]);
  });

  test.for<[string]>([
    ["match mood | happy => A. | other => B. end --[[ note ]]"],
    ["match mood | happy => A. | other => B. end --[====[ note ]====] -- trailing"],
    ["match(mood) | happy => A. | other => B. end --[[ note ]]"],
  ])("`%s` closes its one-line set before a trailing comment", ([line], context) => {
    expect(blocks(scene(line))[0]).toMatchObject({ name: SINGLE });
    expect(play(scene(line), context)).toEqual({ errors: [], warnings: [], out: "A.\nAfter.\n" });
  });

  test.each([
    ["a word that starts with the keyword", "matchbox | A. | B. end"],
  ])("%s does not open a one-line conditional set", (_, line) => {
    expect(blocks(scene(line)).map(({ name }) => name)).not.toContain(SINGLE);
  });

  test("the editor and the tree give a bare-value line the same scopes", async () => {
    const text = scene("match mood | happy => A. | other => B. end", "cycle | plural n | one => A. | other => B. end | C. end", "plural 1 | one => A. | other => B. end");
    const result = await compareEnginesFull(text);
    expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
  });
});
