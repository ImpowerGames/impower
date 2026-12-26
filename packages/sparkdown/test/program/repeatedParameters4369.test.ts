import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileScript, programSession, recordedScript, storyBeats } from "./programHarness";

const messagesIn = (program: SparkProgram, pattern: RegExp): string[] =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ severity, range: { start, end }, message }) => {
      const text = typeof message === "string" ? message : message.value;
      return `${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${text}`;
    })
    .filter((report) => pattern.test(report));

const ERRORS = /^1 /;
const LINT = /already defined on column/;

const FUNCTIONS: [does: string, parameters: string, body: string, given: string, gives: string][] = [
  ["reads it", "(a, a)", "return a", "(1, 2)", "2"],
  ["assigns it", "(a, a)", "a = a + 5; return a", "(1, 2)", "7"],
  ["takes more arguments", "(a, a, ...)", "return a .. select('#', ...)", "(1, 2, 3, 4)", "22"],
  ["is given fewer arguments", "(a: number?, a: number?)", "return tostring(a)", "(1)", "nil"],
  ["has a parameter between", "(a, b, a)", "return a .. b", "(1, 2, 3)", "32"],
  ["reads it in a nested function", "(a, a)", "local g = function() return a end; return g()", "(1, 2)", "2"],
  ["assigns it in a nested function", "(a, a)", "local function g() a = a + 1 end; g(); return a", "(1, 2)", "3"],
];

interface Written {
  readonly top?: string[];
  readonly scene?: string[];
  readonly call: string;
}

const PLACES: [place: string, write: (n: number, written: string) => Written][] = [
  ["a declared function", (n, written) => ({ top: [`function f${n}${written} end`], call: `f${n}` })],
  ["a local function", (n, written) => ({ scene: [`local function f${n}${written} end`], call: `f${n}` })],
  ["a function value", (n, written) => ({ scene: [`local f${n} = function${written} end`], call: `f${n}` })],
  ["a stored function", (n, written) => ({ top: [`store f${n} = function${written} end`], call: `f${n}` })],
  [
    "a function in a function",
    (n, written) => ({ top: [`function f${n}(...)`, `  local function g${written} end`, "  return g(...)", "end"], call: `f${n}` }),
  ],
  ["a function of a table", (n, written) => ({ top: [`store t${n} = {}`, `function t${n}.f${written} end`], call: `t${n}.f` })],
  ["a method of a table", (n, written) => ({ top: [`store t${n} = {}`, `function t${n}:f${written} end`], call: `t${n}:f` })],
  ["a definition's field", (n, written) => ({ top: [`define d${n} {`, `  f = function${written} end`, "}"], call: `d${n}.f` })],
  ["a definition's method", (n, written) => ({ top: [`define d${n} {`, `  function f${written} end`, "}"], call: `d${n}:f` })],
];

const NO_LINT = "a definition's method";

const lintsOf = (lines: readonly string[]): string[] =>
  lines.flatMap((text, line) => {
    const list = /\(([ab][^()]*)\)/.exec(text);
    if (!list || !/ end$/.test(text)) return [];
    const first = list.index + 1;
    const second = list.index + list[0].lastIndexOf("a", list[0].includes(":") ? list[0].lastIndexOf(":") : undefined);
    return [`2 ${line}:${second}-${line}:${second + 1} Function parameter 'a' already defined on column ${first + 1}`];
  });

describe("a function whose parameters repeat a name holds the last argument of the name, as in Luau (I-4369)", () => {
  test.for(PLACES)("%s", ([place, write], context) => {
    const written = FUNCTIONS.map(([, parameters, body], n) => write(n, `${parameters} ${body}`));
    const lines = [
      ...written.flatMap(({ top = [] }) => top),
      "scene start",
      ...written.flatMap(({ scene = [] }) => scene).map((line) => `  ${line}`),
      ...FUNCTIONS.map(([does, , , given], n) => `  It ${does} and gives {${written[n]!.call}${given}}.`),
      "end",
      "",
    ];
    const { program } = compileScript(lines.join("\n"));
    expect(messagesIn(program, ERRORS)).toEqual([]);
    expect(messagesIn(program, LINT)).toEqual(place === NO_LINT ? [] : lintsOf(lines));
    const { beats, errors } = storyBeats(recordedScript(lines.join("\n"), context), "start");
    expect(errors).toEqual([]);
    expect(beats.map(({ text }) => text.trim())).toEqual(FUNCTIONS.map(([does, , , , gives]) => `It ${does} and gives ${gives}.`));
  });

  test.for([
    ["a handler", "handler", (value: string) => `button "Go" @click={ local f = function(a, a) return a end; r = f(1, 2) + ${value} }`],
    ["a component's handler", "component", (value: string) => `button "Go" @click={ local f = function(a, a) return a end; r = f(1, 2) + ${value} }`],
  ] as const)("%s", ([, kind, handler], context) => {
    const lines = [
      "store r = 0",
      kind === "handler" ? "layout form {" : "component form {",
      `  ${handler("40")}`,
      "}",
      "scene start",
      "  Got {r}.",
      "end",
      "",
    ];
    const { program } = compileScript(lines.join("\n"));
    expect(messagesIn(program, ERRORS)).toEqual([]);
    expect(messagesIn(program, LINT)).toEqual([expect.stringContaining("Function parameter 'a' already defined")]);
    const id = /"exprId":"([^"]+)"/.exec(
      JSON.stringify(kind === "handler" ? program.sparkle?.layouts?.["form"] : program.sparkle?.components?.["form"]),
    )![1]!;
    const story = recordedScript(lines.join("\n"), context);
    story.EvaluateFunction(id, [0]);
    expect(storyBeats(story, "start").beats.map(({ text }) => text.trim())).toEqual(["Got 42."]);
  });
});

const SCENE = ["scene start", "  A.", "end", ""];
const repeated = (line: number, from: number, name: string) =>
  `1 ${line}:${from}-${line}:${from + name.length} Multiple arguments with the same name: \`${name}\``;

describe("a parameter that repeats a name is an error on the repeated name outside a function (I-4369)", () => {
  test.each<[string, string[], string[]]>([
    ["a scene", ["scene s(a, a)", "  x", "end"], [repeated(0, 11, "a")]],
    ["a scene with more arguments", ["scene s(a, a, ...)", "  x", "end"], [repeated(0, 11, "a")]],
    ["a scene that repeats it twice", ["scene s(a, a, a)", "  x", "end"], [repeated(0, 11, "a"), repeated(0, 14, "a")]],
    ["a branch", ["scene s", "  x", "  branch b(hp: number, hp: number)", "    y", "  end", "end"], [repeated(2, 23, "hp")]],
    ["a component", ["component card(x, y, x) {", '  text "{x}"', "}"], [repeated(0, 21, "x")]],
    ["a scene's `_`", ["scene s(_, _)", "  x", "end"], []],
  ])("%s", (_place, lines, reports) => {
    expect(messagesIn(compileScript([...lines, ...SCENE].join("\n")).program, ERRORS)).toEqual(reports);
  });

  test("the report follows its header when lines are added above it, and goes when the name is changed", () => {
    const session = programSession(["store a = 1", "scene s(b, b)", "  x", "end", ...SCENE].join("\n"));
    session.edit("store a = 1", "store a = 1\nstore c = 2\n");
    expect(messagesIn(session.program, ERRORS)).toEqual([repeated(3, 11, "b")]);
    session.edit("(b, b)", "(b, d)");
    expect(messagesIn(session.program, ERRORS)).toEqual([]);
  });
});

test("a component's parameters are those of its header, and not those of a function in its body (I-4369)", () => {
  const { program } = compileScript(
    ["component card(x) {", '  button "{x}" @click={ local f = function(q) return q end; f(1) }', "}", ...SCENE].join("\n"),
  );
  expect(program.sparkle?.components?.["card"]).toMatchObject({ params: ["x"] });
});
