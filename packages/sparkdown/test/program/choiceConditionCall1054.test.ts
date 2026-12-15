import { describe, expect, it } from "vitest";
import { compileScript, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const script = (first: string, second: string) =>
  [
    "store calls = 0",
    "store t = { n = 1 }",
    "function allowed()",
    "  return true",
    "end",
    "function denied()",
    "  return false",
    "end",
    "function t:open(k)",
    "  return k == self.n",
    "end",
    "scene start",
    "  choose",
    `    * ${first} First`,
    `    * ${second} Second`,
    "  end",
    "end",
    "",
  ].join("\n");

const menuTexts = (context: RecordingContext, first: string, second: string) => {
  const { program } = compileScript(script(first, second));
  const run = storyRun(recordedScript(script(first, second), context), []);
  const errors = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map((d) => d.message);
  expect(errors).toEqual([]);
  expect(run.errors).toEqual([]);
  return run.menus[0]?.choices.map((c) => c.text);
};

describe("a choice's own condition may call a function (I-1054)", () => {
  const cases: [string, string][] = [
    ["if (calls == 0)", "if (calls == 1)"],
    ["if allowed()", "if denied()"],
    ["if (allowed())", "if (denied())"],
    ["if not denied()", "if not allowed()"],
    ["if ((allowed()) and (calls == 0))", "if (denied() or (calls > 0))"],
    ["if t:open(1)", "if t:open(2)"],
    ["if (math.max(calls, 1) == 1)", "if (math.max(calls, 1) == 2)"],
    ['if (#("(") == 1)', 'if (#(")") == 2)'],
    ["if t:open(#[=[)]=])", "if t:open(#[=[))]=])"],
    ["if t:open(--[[ ) ]] 1)", "if t:open(--[[ ) ]] 2)"],
    ["if (t:open(--[==[ ( ]==] 1))", "if (t:open([[)]] and 2))"],
    ["if t:open(#[====[) ] ]====] - 3)", "if t:open(--[====[) ] ]====] 2)"],
    ["if t:open(#`{ `)` }`)", "if t:open(#`{ `) ` }`)"],
    ['if t:open(#`{({x = ")"}).x}`)', 'if t:open(#`{({x = "))"}).x}`)'],
  ];
  for (const [first, second] of cases) {
    it(`${first} / ${second}`, (context) => {
      expect(menuTexts(context, first, second)).toEqual(["First"]);
    });
  }
});

describe("a choice line whose condition cannot be read is reported and leaves the next choice alone (I-1054, I-1954)", () => {
  const lines: [string, string][] = [
    ["thirty unclosed \"[[x]]\" regions", `* if f(${"[[x]] ".repeat(30)}First`],
    ["thirty unclosed \"--[[x]]\" regions", `* if f(${"--[[x]] ".repeat(30)}First`],
    ["an interpolation holding a long string", "* if f(#`{[[)]]}`) First"],
    ["an interpolation holding a level-1 long string", "* if f(#`{[=[)]=]}`) First"],
    ["an interpolation holding a block comment", "* if f(#`{--[[ ) ]] 1}`) First"],
  ];
  for (const [name, line] of lines) {
    it(name, (context) => {
      const source = ["scene start", "  choose", `    ${line}`, "    * Fallback", "  end", "end", ""].join("\n");
      const { program } = compileScript(source);
      const errors = Object.values(program.diagnostics ?? {})
        .flat()
        .filter((d) => d.severity === 1)
        .map((d) => [
          d.range.start.line,
          d.range.start.character,
          d.range.end.character,
          typeof d.message === "string" ? d.message : d.message.value,
        ]);
      const run = storyRun(recordedScript(source, context), []);
      const menu = run.menus[0]?.choices.map((c) => c.text) ?? [];
      expect(errors).toEqual([[2, 9, 11, expect.stringContaining("This condition cannot be read here")]]);
      expect(run.errors).toEqual([]);
      expect(menu).toEqual(["Fallback"]);
    });
  }
});

describe("a long string or block comment in a choice's condition ends at its own first close (I-1054)", () => {
  for (const level of [1, 2, 3, 4]) {
    const eq = "=".repeat(level);
    for (const [kind, condition] of [
      ["string", `(#[${eq}[a]]${eq}] == 2)`],
      ["comment", `(t:open(1) --[${eq}[a]]${eq}] )`],
    ]) {
      it(`level ${level} ${kind}`, (context) => {
        expect(menuTexts(context, `if ${condition} ]${eq}]) Tail`, "if denied()")).toEqual([`]${eq}]) Tail First`]);
      });
    }
  }
});
