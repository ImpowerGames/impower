import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { describe, expect, test } from "vitest";
import { storyAlternatorArms } from "../../src/compiler/syntax/alternators";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { getParser } from "./grammarSnapshot";
import { readGrammarSource } from "./grammarSource";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { coded, isCoded } from "../reportText";

const SET = "LuauSparkdownConditionalAlternatorBlock";

const scene = (...lines: string[]) =>
  ["scene start", '  local mood = "happy"', "  local n = 2", '  local player = { mood = "happy" }', ...lines.map((line) => `  ${line}`), "  After.", "end", ""].join("\n");

const inArm = (line: string) => scene("queue", `  | ${line}`, "end");

const sets = (text: string) => {
  const found: { node: SyntaxNode; text: string; value: string | undefined; arms: string | undefined }[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: (ref) => {
        if (ref.name !== SET) return;
        const node = ref.node;
        const condition = getDescendent("LuauConditionalAlternatorCondition", node);
        const value = condition ? text.slice(condition.from, condition.to).trim() : undefined;
        found.push({ node, text: text.slice(ref.from, ref.to).trim(), value, arms: storyAlternatorArms(node)?.name });
      },
    });
  return found;
};

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, warnings: ctx.warningMessages, out: ctx.story.ContinueMaximally() };
};

const WRITTEN_FINDINGS: [string, string, string][] = [
  ["a string with spaces (6944032782)", '"very happy"', "match"],
  ["a long string holding a bar (6945053806)", "[=[a | b]=]", "match"],
  ["a long string of a higher level holding a lower closer (6945053806)", "[====[a ]=====] | b]====]", "match"],
  ["a nested interpolated backtick string (6948037598)", "`outer {`a | b`}`", "match"],
  ["an interpolated string holding a quote and a bar (6948664604)", `"{'a" | b'}"`, "match"],
  ["an interpolated string holding a comment with a bar (6948664604)", '"{1 --[[ " | hidden ]]}"', "match"],
  ["a call", "string.upper(mood)", "match"],
  ["a concatenation", 'mood .. "_day"', "match"],
  ["a method call", "player.mood:upper()", "match"],
  ["an index", "player['mood']", "match"],
  ["a reserved word", "true", "match"],
  ["nil", "nil", "match"],
  ["a sum", "n - 1", "plural"],
  ["an if expression (6953093040)", 'if true then "happy" else "sad"', "match"],
];

const WRITTEN_BARE: [string, string, string][] = [
  ["a name", "mood", "match"],
  ["a name after a dot", "player.mood", "match"],
  ["a dotted name with spaces around the dot (6949388435)", "player . mood", "match"],
  ["a leading-dot number (6948664604)", ".5", "plural"],
  ["a number with an underscore after its exponent mark (6949388435)", "1e_2", "plural"],
  ["a negative number", "-1", "plural"],
  ["a hexadecimal number", "0x1F", "plural"],
];

describe("a story match or plural reads its value to the end of the line", () => {
  test("the grammar keeps no copy of Luau value syntax for the one-line reading", () => {
    const { repository, variables } = readGrammarSource();
    expect(Object.keys(variables).filter((name) => name.startsWith("LUAU_ONE_LINE_ALTERNATOR_"))).toEqual([]);
    expect(repository.LuauSparkdownConditionalAlternatorHead.begin).toBe("\\G");
  });

  test.each([...WRITTEN_FINDINGS, ...WRITTEN_BARE])("%s (`%s`) is the value, bare and in brackets", (_, value, keyword) => {
    const arms = keyword === "plural" ? ["| one => A.", "| other => B.", "end"] : ["| happy => A.", "| other => B.", "end"];
    for (const [head, expected] of [[`${keyword} ${value}`, value], [`${keyword}(${value})`, `(${value})`]] as const) {
      const [set] = sets(scene(head, ...arms));
      expect(set).toMatchObject({ text: [head, ...arms].join("\n  "), value: expected, arms: "LuauSparkdownAlternatorArmLines" });
    }
  });

  test.for<[string, string]>([
    ["a dotted name", "match player --[[c]] . mood"],
    ["a bracketed index", 'match(player --[[c]] ["mood"])'],
    ["a dotted name, after a level-1 comment,", "match player --[=[c]=] . mood"],
    ["a dotted name, after a level-4 comment,", "match player --[====[c]====] . mood"],
    ["a bracketed index, after a level-1 comment,", 'match(player --[=[c]=] ["mood"])'],
    ["a bracketed index, after a level-4 comment,", 'match(player --[====[c]====] ["mood"])'],
  ])("%s with a block comment before its accessor is one value (6953765551, 6954213450)", ([, head]) => {
    const [set] = sets(scene(head, "| happy => A.", "| other => B.", "end"));
    expect(set!.value).toMatch(/mood/);
  });

  test("a path with a block comment before its accessor is one value in Luau code too (6954213450)", (context) => {
    expect(play(scene("& local v = player --[[c]] . mood", "{v}"), context)).toEqual({ errors: [], warnings: [], out: "happy\nAfter.\n" });
  });

  test.for<[string, string]>([
    ["a bar in a long string (6944586878)", "match [[a | b]]"],
    ["a bar in a long string of a higher level (6945053806)", "match [====[a ]=====] | b]====]"],
    ["a bar in a line comment (6944586878)", "match mood -- a | b"],
    ["a bar in a block comment (6944586878)", "match mood --[[ a | b ]]"],
    ["a bar in a nested backtick string (6948037598)", "match `outer {`a | b`}`"],
    ["a quote and a bar in an interpolation (6948664604)", `match "{'a" | b'}"`],
    ["a comment and a bar in an interpolation (6948664604)", `match "{1 --[[ " | hidden ]]}"`],
    ["a bare name", "match mood"],
    ["a bracketed name", "match(mood)"],
    ["a concatenation", 'match mood .. ""'],
    ["a number", "plural n"],
  ])("a multi-line header with %s stays multi-line and plays its arms", ([, head], context) => {
    const lines = [head, "| other => B.", "end"];
    const [set] = sets(scene(...lines));
    expect(set).toMatchObject({ text: lines.join("\n  "), arms: "LuauSparkdownAlternatorArmLines" });
    expect(play(scene(...lines), context)).toEqual({ errors: [], warnings: [], out: "B.\nAfter.\n" });
  });

  test.for<[string]>([["match x +"], ["match x and"], ["match x .."], ["match x =="], ["plural #"]])(
    "a head `%s` whose operator waits for its operand ends at its line: a line that begins with a bar begins an arm",
    ([head], context) => {
      const lines = [head, "| 1 => Hello.", "end"];
      const [set] = sets(scene(...lines));
      expect(set).toMatchObject({ text: lines.join("\n  "), arms: "LuauSparkdownAlternatorArmLines" });
      expect(play(scene(...lines), context).errors.filter((message) => isCoded(message, "text-after-alternator-value", "block-after-keyword-value"))).toEqual([]);
    },
  );

  test("in an arm, a keyword and a value with no arms below them is a nested set with no arms", (context) => {
    expect(play(inArm("plural n"), context).errors).toContain(coded("alternator-without-options", { alternator: "plural" }));
  });

  test("the editor and the tree give the new readings the same scopes", async () => {
    const text = scene(
      'match "very happy"',
      "| other => B.",
      "end",
      "match `outer {`a | b`}`",
      "| other => B.",
      "end",
      "plural .5",
      "| one => A.",
      "| other => B.",
      "end",
      "match [[a | b]]",
      "| other => B.",
      "end",
      "cycle",
      "| match mood",
      "  | happy => A.",
      "  | other => B.",
      "  end",
      "| C.",
      "end",
    );
    const result = await compareEnginesFull(text);
    expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
  });
});
