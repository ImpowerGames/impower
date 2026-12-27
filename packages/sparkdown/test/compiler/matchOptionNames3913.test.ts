import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { getParser } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";
const NO_NAME =
  "An option of a `match` needs a name: write `| value => ...`, or `| other => ...` for every other value";

const problemsOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program as {
    diagnostics?: Record<
      string,
      { message: string | { value: string }; range: { start: { line: number; character: number }; end: { line: number; character: number } } }[]
    >;
  };
  const rows = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map(({ message, range }) => ({
    message: typeof message === "string" ? message : message.value,
    at: range.start.line === range.end.line ? rows[range.start.line]!.slice(range.start.character, range.end.character) : "several lines",
  }));
};

const nodesNamed = (name: string, text: string) => {
  const found: string[] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: (ref) => {
        if (ref.name === name) found.push(text.slice(ref.from, ref.to));
      },
    });
  return found;
};

const inScene = (...body: string[]) => ["store v = 1", "store n = 0", "scene start", ...body.map((line) => `  ${line}`), "end", ""].join("\n");
const inFunction = (...body: string[]) =>
  ["store v = 1", "store n = 0", "function f()", ...body.map((line) => `  ${line}`), "end", "scene start", "  & f()", "end", ""].join("\n");

const FORMS: [string, (arm: string) => string][] = [
  ["over several lines", (arm) => inScene("match v", `  | ${arm}`, "  | other => 2", "end")],
  ["on one line in an option", (arm) => inScene("queue", `  | match v | ${arm} | other => 2 end`, "end")],
  ["in braces", (arm) => inScene(`Got {match v | ${arm} | other => 2 end}.`)],
  ["in braces with no `end`", (arm) => inScene(`Got {match(v)|${arm}|other=>2}.`)],
  ["glued into a line", (arm) => inScene(`Got .. match(v)|${arm}|other=>2 .. now.`)],
  ["as a function's value", (arm) => inFunction(`local r = match v | ${arm} | other => 2 end`, "return r")],
  ["as an argument", (arm) => inFunction(`return tostring(match v | ${arm} | other => 2 end)`)],
  ["as a function's statement", (arm) => inFunction("match v", `  | ${arm}`, "  | other => n = 2", "end")],
  ["as a function's one-line statement", (arm) => inFunction(`match v | ${arm} | other => n = 2 end`)],
  ["after an `&`", (arm) => inScene(`& match v | ${arm} | other => n = 2 end`)],
  ["nested in a named option", (arm) => inScene("match 1", `  | 1 => match v | ${arm} | other => 2 end`, "  | other => 3", "end")],
  ["nested in a value", (arm) => inFunction(`return match 1 | 1 => match v | ${arm} | other => 2 end | other => 3 end`)],
];

describe("an option of a `match` with no name is an error at that option (I-3913)", () => {
  test.each(
    FORMS.flatMap(([form, write]) => ['"Blade"', "n = n + 1", "n == 1", "warrior = 5", "1 = 5"].map((arm) => ({ form, arm, text: write(arm) }))),
  )("`| $arm`, $form", ({ arm, text }) => {
    const [first, ...rest] = problemsOf(text);
    expect(first?.message).toBe(NO_NAME);
    expect(first?.at.replace(/^\|\s*/, "| ")).toBe(`| ${arm}`);
    expect(rest).toEqual([]);
  });

  test("each unnamed option has its own error, and an empty one is marked at its bar", () => {
    expect(problemsOf(inScene("queue", "  | match v | Small. | | Big. end", "end"))).toEqual([
      { message: NO_NAME, at: "| Small." },
      { message: NO_NAME, at: "|" },
      { message: NO_NAME, at: "| Big." },
    ]);
  });

  test("an option of several lines is marked on its first line", () => {
    expect(problemsOf(inScene("match v", "  |", "    One.", "    Two.", "  | One.", "    Two.", "end"))).toEqual([
      { message: NO_NAME, at: "|" },
      { message: NO_NAME, at: "| One." },
    ]);
  });

  test("an option of several lines in a function is marked on its first line", () => {
    expect(problemsOf(inFunction("match v", "  |", "    n = 1", "    n = 2", "  | n = 3", "    n = 4", "end"))).toEqual([
      { message: NO_NAME, at: "|" },
      { message: NO_NAME, at: "| n = 3" },
    ]);
  });

  test.each([
    ["plural", "plural(v) | One. | Two. end"],
    ["cycle", "cycle | One. | Two. end"],
    ["queue", "queue | One. | Two. end"],
    ["chain", "chain | One. | Two. end"],
    ["shuffle", "shuffle | One. | Two. end"],
  ])("a %s keeps its unnamed options", (_, set) => {
    expect(problemsOf(inScene("queue", `  | ${set}`, "end"))).toEqual([]);
  });

  test("a set with no option shows the new form", () => {
    const messages = problemsOf(inScene("match v", "end")).map(({ message }) => message);
    expect(messages).toContain("A `match` needs at least one arm, written `| value => ...`");
  });

  test("a line before the first option shows the new form", () => {
    const messages = problemsOf(inScene("match v", "  Stray.", "  | 1 => One.", "end")).map(({ message }) => message);
    expect(messages).toEqual(["This line is in no arm of the `match`: an arm starts with `|`, as in `| 1 => One.`"]);
  });
});

const NAMED = [
  inScene("match v", "  | warrior => A shield.", "  | -1.5=>Cold.", '  | "back line" => A bow.', "  | true =>", "    Yes.", "  | other => -> start", "end"),
  inScene("match v | 1 => One. | 'two' => Two. | other => HP = 3 end"),
  inScene('She buys .. plural(v)|one=>an apple|other=>some apples .. today.', 'Press {match v | phone => "Tap" | other => "Click" end} to start.'),
  inFunction("match v", "  | warrior => n = n + 1", "  | other => n += 2", "end", 'return plural(v) | one => "a" | other => "b" end'),
];

test.each([
  ["in braces", inScene("Got {cycle|n = 5|2}."), 2],
  ["after an `&`", inScene("& cycle|n = 5|n = 6 end"), 2],
  ["in a function", inFunction("cycle|n = 5|n += 6|n = 7 end"), 3],
  ["in a named option", inScene("Got {match(v)|a=>n = 5|other=>2}."), 2],
])("an assignment %s ends at a bar with no space before it", (_, text, bars) => {
  expect(nodesNamed("LuauAlternatorSeparator", text)).toHaveLength(bars);
  expect(problemsOf(text)).toEqual([]);
});

describe("a name and its `=>` in the grammar (I-3913)", () => {
  test("each has a node of its own", () => {
    const [block] = NAMED as [string];
    expect(nodesNamed("LuauAlternatorAssignmentName", block)).toEqual(["warrior", "other"]);
    expect(nodesNamed("LuauAlternatorKeyValue", block)).toEqual(["-1.5", '"back line"', "true"]);
    expect(nodesNamed("LuauAlternatorAssignmentOperator", block)).toEqual(["=>", "=>", "=>", "=>", "=>"]);
  });

  test.each(["|a = 1", "| a == 1", "| 1 = 1", "| a >= 1", "| a = > 1"])("`%s` holds no name", (arm) => {
    const text = inScene(`match v ${arm} end`);
    expect(nodesNamed("LuauAlternatorAssignmentName", text)).toEqual([]);
    expect(nodesNamed("LuauAlternatorKeyValue", text)).toEqual([]);
  });

  test.each(NAMED)("both engines agree: %s", async (text) => {
    const { divergences } = await compareEnginesFull(text);
    expect(divergences, formatDivergences(text, divergences)).toEqual([]);
  });
});
