import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { statementExtentProblems } from "./luauStatementExtents";
import { LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";
import { officialSyntaxErrors, parseOfficialSyntax } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const luau = await loadOfficialLuauVm();

const CLOSED_VALUES = [
  '"x"',
  "'x'",
  "`x`",
  "[[x]]",
  "[=[x]=]",
  "(2)",
  "{}",
  "t[1]",
  "g(1)",
  'g"x"',
  "g{1}",
  "...",
  "b :: {}",
  "b :: number?",
  "b :: Box<number>",
  "b :: Box<() -> number>",
  "b :: () -> Box<number>",
  "b :: number | Box<number>",
  "b :: Box<Box<Box<Box<number>>>>",
  "b :: (number?) -> { Box<number> } | 'x' | Box<'x' | number>",
  "1 + b :: Box<number>",
  "b + (1)",
  "b or g(1)",
  'b .. "x"',
  "b == (2)",
  "not (b)",
  "-(1)",
  "#t[2]",
  "if b then 1 else (2)",
  "if b then(1)else(2)",
  "1 + if b then 1 else (2)",
  "if b then 1 else if c then 3 else (4)",
  "if c == 0 then(1)elseif(b)then(2)else(3)",
];
const OPEN_VALUES = ["3", "b", "nil", "true", "t.k", "...", "if b then 1 else 2", "if b then(1)else 2", "1 + if b then 1 else c", "if b then 1 elseif c then 3 else b"];

const STATEMENTS = [
  "while n < 2 do n = n + 1 end",
  "for i = 1, 2 do n = n + 1 end",
  "if true then n = 2 end",
  "repeat n = n + 1 until n == 2",
  "do n = 2 end",
  "local z = 1 n = z",
  "function q() n = 5 end q()",
  "local function h() n = 5 end h()",
  "n = 2",
  "n += 2",
  "n, c = 2, 3",
  "t.k = 2 n = t.k",
  "t[1] = 5 n = t[1]",
  "g(1)",
  "g'x'",
  "type = 4 n = type",
];
const TYPE_STATEMENTS = ["type T = number", "export type T = number", "type function T() return nil :: any end"];

const DECLARATIONS = ["local s = V", "local r, s = 1, V", "s = V", "s, c = 1, V", "t.s = V", "s ..= V"];

const forms = (declaration: string, statement: string): string[] => [
  ...CLOSED_VALUES.flatMap((value) => ["", " "].map((space) => declaration.replace("V", () => value) + space + statement)),
  ...OPEN_VALUES.map((value) => `${declaration.replace("V", () => value)} ${statement}`),
];

const inFunction = (body: string) => `function f(...)\n  ${body}\nend`;

function extentProblems(body: string): string[] {
  const text = inFunction(body);
  const { root, errors } = parseOfficialSyntax(text);
  expect(errors, `Luau accepts ${body}`).toBe(0);
  return statementExtentProblems(parseSource(text), text, { luau: text, root, from: 0, to: text.length, documentOffset: (at) => at });
}

const LOCALS =
  "local n: any, s: any, b: any, c: any, type: any = 0, 0, 1, 1, 9 local t: any = { 1, { 1 }, k = 1 } local g: any = function(a) return a end";

type Place = [name: string, write: (body: string) => string, result: string];
const PLACES: Place[] = [
  ["in a function", (body) => `${body}\n  return tostring(n)`, "return tostring(n)"],
  ["in an alternator's arm", (body) => `return cycle | ${body} n | 3 end`, "return tostring(n)"],
];

function play(text: string, context: RecordingContext): { errors: string[]; output: string | null } {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: story.ContinueMaximally() };
}

function returnsAsLuau(bodies: string[], [, write, result]: Place, context: RecordingContext, head = LOCALS) {
  const source = `${bodies.map((body, i) => `function f${i}(...)\n  ${head}\n  ${write(body)}\nend\n`).join("")}scene start\n${bodies.map((_, i) => `  Form ${i} gives {f${i}(4)}.`).join("\n")}\nend\n`;
  const wanted = bodies.map((body, i) => {
    const run = luau(`local function f(...)\n  ${head}\n  ${body}\n  ${result}\nend\nreturn f(4)`);
    expect(run.error, body).toBeNull();
    return `Form ${i} gives ${run.returned.replace(/^"|"$/g, "")}.`;
  });
  const { errors, output } = play(source, context);
  expect(errors).toEqual([]);
  expect(output?.trim().split("\n").map((line, i) => `${bodies[i]} | ${line.trim()}`)).toEqual(wanted.map((line, i) => `${bodies[i]} | ${line}`));
}

const STORES = "type Box<T> = { value: T }\nstore n: any = 0\nstore s: any = 0\nstore b: any = 1\nstore c: any = 1\nstore t: any = { 1, { 1 }, k = 1 }\nfunction g(a: any): any\n  return a\nend\n";
const STORY_VALUES = ['"x"', "`x`", "[[x]]", "(2)", "{}", "t[1]", "g(1)", "b :: {}", "b :: number?", "b :: Box<number>", "b + (1)", "if b then 1 else (2)"];
const STORY_OPEN_VALUES = ["2", "b", "if b then 1 else 2", "if b then 1 elseif c then 2 else c"];
const STORY_STATEMENTS: [string, number][] = [
  ["while n < 2 do n = n + 1 end", 2],
  ["for i = 1, 2 do n = n + 1 end", 2],
  ["if true then n = 2 end", 2],
  ["repeat n = n + 1 until n == 2", 2],
  ["do n = 2 end", 2],
  ["local z = 1", 0],
  ["n = 2", 2],
  ["n += 2", 2],
  ["n, c = 2, 3", 2],
  ["t[1] = 5 n = t[1]", 5],
  ["g(1)", 0],
];

describe("a value ends at the statement written directly after it", () => {
  test.each(DECLARATIONS.flatMap((declaration) => [...STATEMENTS, ...TYPE_STATEMENTS].map((statement) => [declaration, statement])))("%s, then %s", (declaration, statement) => {
    for (const body of forms(declaration!, statement!)) expect(extentProblems(body), body).toEqual([]);
  });

  test.each([
    ["return", "do return VALUE end n = 1"],
    ["break", "while true do s = VALUE GLUE break end"],
    ["continue", "for i = 1, 2 do s = VALUE GLUE continue end"],
    ["until", "repeat g(1) until VALUE GLUE n = 1"],
    ["a call", "g(VALUE)GLUE n = 1"],
    ["a call by a string", "g'x'GLUE n = VALUE"],
  ])("ends at %s", (_, line) => {
    for (const value of CLOSED_VALUES) for (const space of ["", " "]) {
      const body = line.replace("VALUE", () => value).replace(/ ?GLUE /, space);
      expect(extentProblems(body), body).toEqual([]);
    }
  });

  test.for(PLACES)("runs as in Luau %s", (place, context) => {
    const statements = STATEMENTS.filter((statement) => statement !== "type = 4 n = type");
    returnsAsLuau(
      statements.flatMap((statement, i) => [CLOSED_VALUES[i % CLOSED_VALUES.length]!, CLOSED_VALUES[(i * 5 + 3) % CLOSED_VALUES.length]!].flatMap((value) => [`s = ${value}${statement}`, `local s = ${value} ${statement}`])),
      place,
      context,
    );
  });

  test("runs in a definition's method", (context) => {
    const methods = ['s = "x"while n < 2 do n = n + 1 end', "s = {}if true then n = 2 end", "local s = g(1)n = 2", "s = (1)for i = 1, 2 do n = n + 1 end", "s = t[1]repeat n = n + 1 until n == 2"];
    const source = `define pet {\n  k = 1\n${methods.map((body, i) => `  go${i}()\n    ${LOCALS}\n    ${body}\n    return n\n  end\n`).join("")}}\nscene start\n  ${methods.map((_, i) => `{pet:go${i}()}`).join(" ")}\nend\n`;
    expect(play(source, context)).toEqual({ errors: [], output: "2 2 2 2 2\n" });
  });

  test.each([
    ["on an `&` line", "& s = "],
    ["on an `&` line's declaration", "& local v = "],
    ["on a story line of statements", "s = "],
    ["on a story line's declaration", "local v = "],
  ])("runs %s", (_, start) => {
    const values = [...STORY_VALUES.flatMap((value) => [value, `${value} `]), ...STORY_OPEN_VALUES.map((value) => `${value} `)];
    for (const value of values) for (const [statement] of STORY_STATEMENTS) {
      const text = `${STORES}scene start\n  ${start}${value}${statement}\n  Got {n}.\nend\n`;
      expect(new LuauUnitCompile(text, NOT_SYNTAX_IN_STORY).cold, text).toEqual([]);
    }
  });

  test("gives story lines the result of the spaced spelling", (context) => {
    const lines = STORY_STATEMENTS.flatMap(([statement, n], i) =>
      ["& s = ", "& local v = ", "s = ", "local v = "].flatMap((start, j) =>
        [`${STORY_VALUES[(i + j * 3) % STORY_VALUES.length]}`, `${STORY_VALUES[(i + j * 3) % STORY_VALUES.length]} `, `${STORY_OPEN_VALUES[(i + j) % STORY_OPEN_VALUES.length]} `].map((value) => ({ line: `${start}${value}${statement}`, n })),
      ),
    );
    const source = `${STORES}scene start\n  -> run0\nend\n${lines
      .map(({ line }, i) => `scene run${i}\n  & n = 0\n  & t[1] = 1\n  ${line}\n  Got {n}.\n  ${i + 1 < lines.length ? `-> run${i + 1}` : "done"}\nend\n`)
      .join("")}`;
    const { errors, output } = play(source, context);
    expect(errors).toEqual([]);
    expect(output?.trim().split("\n").map((shown, i) => `${lines[i]!.line} ${shown}`)).toEqual(lines.map(({ line, n }) => `${line} Got ${n}.`));
  });

  test("reads an assignment after another one on an `&` line, and still reports a second operator", (context) => {
    const source = `${STORES}scene start\n  & s = 5 n = 7; b = 9 c += 1\n  & g(1) s = s + 1 n = n + 1\n  Got {s} {n} {b} {c}.\nend\n`;
    expect(play(source, context)).toEqual({ errors: [], output: "Got 6 8 9 2.\n" });
    const twice = new LuauUnitCompile(`${STORES}scene start\n  & s = 5 = 7\nend\n`, NOT_SYNTAX_IN_STORY);
    expect(twice.cold.map((report) => report.text)).toEqual(["11:10 Expected identifier when parsing expression, got '='"]);
  });
});

describe("`...` before an operator", () => {
  const OPERATORS = ["+ 1", ".. 1", "and 2", "or 2", "== 4", "- 1", ":: any", "* 2 + 1"];

  test("goes on with its declaration, assignment, return and argument", () => {
    for (const operation of OPERATORS)
      for (const line of [`local a = ... ${operation}`, `s = ... ${operation} n = 1`, `return ... ${operation}`, `g(... ${operation})`, `local a = ... ${operation} n = 1`]) {
        expect(extentProblems(line), line).toEqual([]);
      }
  });

  test("still ends at a bar, an `end` and a line's end", () => {
    for (const line of ["local a = ...\n  n = 1", "do local a = ... end n = 1", "local a, d = ..., ... n = 1"]) expect(extentProblems(line), line).toEqual([]);
  });

  test.for(PLACES)("gives Luau's value %s", ([name, , result], context) => {
    const isArm = name.endsWith("arm");
    returnsAsLuau(
      OPERATORS.map((operation) => `local a = ... ${operation} n = a`),
      [name, (body) => (isArm ? `return cycle | ${body} n | 3 end` : `${body} return tostring(n)`), result],
      context,
    );
  });
});

describe("an `if` expression before the next statement on its line", () => {
  const VALUES = ["3", "g(3)", "t[1]", "{1}", "'a'", "b", "1 + 2"];
  const NEXT = ["if s then n = 2 end", "while n < 2 do n = n + 1 end", "for i = 1, 2 do n = n + 1 end", "repeat n = n + 1 until n == 2"];
  const EXPRESSIONS = ["if b then 1 else V", "if b == 2 then 1 elseif c then 2 else V", "1 + if b then 1 else V", "not if b then 1 else V"];
  const LINES = EXPRESSIONS.flatMap((expression) =>
    VALUES.flatMap((value) => NEXT.flatMap((next) => [`s = ${expression.replace("V", () => value)} ${next}`, `local s = ${expression.replace("V", () => value)} ${next}`])),
  );

  test("ends after its else value", () => {
    for (const line of LINES) expect(extentProblems(line), line).toEqual([]);
  });

  test.for(PLACES)("lets the statement run %s", (place, context) => {
    returnsAsLuau(LINES.filter((_, i) => i % 9 === 0), place, context);
  });

  test.each([
    "local v = 3 - if b then 2 else 3 if v then n = 1 end",
    "local v = 3 - --[[a]] if b then 2 else 3 if v then n = 1 end",
    "local v = 3 - --[[a]] --[[b]] if b then 2 else 3 if v then n = 1 end",
    "local v = 1 + -- c\n  if b then 1 else 2 if v then n = 1 end",
    "local v = 3 - if b then 2 else 3 --[[c]] if v then n = 1 end",
    "s = if b then 1 else 2--[[c]]n = 1",
  ])("reads %s with its comments", (line) => {
    expect(extentProblems(line)).toEqual([]);
    expect(new LuauUnitCompile(`${inFunction(`${LOCALS}\n  ${line}`)}\nscene start\nend\n`).cold).toEqual([]);
  });

  test("keeps an `if` that is a value", () => {
    for (const line of ["s = b and if c then 1 else 2", "s = b or if c then 1 else 2", "s = not if c then 1 else 2", "s = 1 + if c then 1 else 2", "s, n = 1, if c then 1 else 2", "s = { 1, if c then 1 else 2 }", "s = { if b then 1 else c , [b] = 1 }"]) {
      expect(extentProblems(line), line).toEqual([]);
    }
  });
});

describe("an `else` or `elseif` after an `if` expression's else value", () => {
  const BLOCKS = [
    "if c then x = if d then 1 else 2 else x = 3 end",
    "if c then x = if d then 1 else (2)else x = 3 end",
    "if c then x = if d then (1)else (2)elseif d then x = 3 end",
    "if c then local z = if d then 1 else 2 else x = 3 end",
    "if c then x = if d then 1 else 2 elseif d then x = 3 end",
    "if c then x = if d then 1 else 2 elseif d then x = 3 else x = 4 end",
    "if c then x = if d then 1 else 2 else if d then x = 3 end end",
    "if c then x = if d then 1 else 2; else x = 3 end",
    "if c then x = (if d then 1 else 2) else x = 3 end",
    "if c then x = tostring(if d then 1 else 2) else x = 3 end",
    "if c then x = if d then if c then 5 else 6 else 7 else x = 3 end",
    "if c then x = if d then(if c then(5)else(6))else(7)else x = 3 end",
    "if c then\n    x = if d then 1 else 2 else x = 3\n  end",
    "if c then x = if d then 1 else 2\n  else x = 3 end",
  ];
  const CALLS = ["true, true", "true, false", "false, true", "false, false"];

  test("belongs to the block", () => {
    for (const block of BLOCKS) expect(extentProblems(block), block).toEqual([]);
    for (const line of ["s = if b then if c then 1 else 2 else 3", "s = if b then if c then(1)else(2)else(3)", "s = if b then if c then 1 else 2 elseif c then 4 else 3", "if if b then 1 else 2 then n = 1 end", "while if b then(nil)else(nil)do n = 1 end"]) {
      expect(extentProblems(line), line).toEqual([]);
    }
  });

  test("runs the block's own branch in a function", (context) => {
    const source = `${BLOCKS.map((block, i) => `function f${i}(c, d)\n  local x: any = 0\n  ${block}\n  return x\nend\n`).join("")}scene start\n${BLOCKS.map((_, i) => `  ${CALLS.map((call) => `{f${i}(${call})}`).join(" ")}`).join("\n")}\nend\n`;
    const wanted = BLOCKS.map((block) => luau(`local function f(c, d)\n  local x: any = 0\n  ${block}\n  return tostring(x)\nend\nreturn ${CALLS.map((call) => `f(${call})`).join(' .. " " .. ')}`).returned.replace(/^"|"$/g, ""));
    const { errors, output } = play(source, context);
    expect(errors).toEqual([]);
    expect(output?.trim().split("\n")).toEqual(wanted);
  });

  test("runs the block's own branch on an `&` line", (context) => {
    const line = "& if c then x = if d then 1 else 2 else x = 3 end\n  Got {x}.";
    const source = `store x = 0\nstore c = false\nstore d = false\nscene start\n  ${line}\n  & c = true\n  ${line}\n  & d = true\n  ${line}\nend\n`;
    expect(play(source, context)).toEqual({ errors: [], output: "Got 3.\nGot 2.\nGot 1.\n" });
  });
});

describe("what stays as it is", () => {
  test("an operator that waits for its operand, and a word that is a name", () => {
    for (const line of ["local s = b >c", "local s = b <c", "if b >c then n = 1 end", "s = b + c n = 1", "s = b < c >n", "s = b :: number > c n = 1", "s = b :: Box<number> >n", "s = b :: Box<>n = 1", "type = 2", "s = type(b)", "s = b type = 2", "s = type b = 1", "s = --[[c]]b", "s = t[1]--[[c]].k", "local s, --[[c]]r = 1, 2"]) {
      expect(extentProblems(line), line).toEqual([]);
    }
  });

  test.each([
    "local s = (b :: number) < c >if true then 1 else 2",
    "local s = b :: number; local r = b < c >if true then 1 else 2",
    'local s = "::" local r = b < c >if true then 1 else 2',
    'local s = ":: Box<" .. b >c',
    "local s = b :: number and b < c >n",
    "local s = b :: number + b < c >n",
    "local s = (b :: number) < c >n",
    "s = g(b :: number, b < c >n)",
    "s = b :: number == b < c >n",
  ])("a comparison after a cast or a string keeps its operand: %s", (line) => {
    expect(extentProblems(line)).toEqual([]);
    const text = `${STORES}scene start\n  & ${line}\n  ${line}\nend\n`;
    const story = parseSource(text);
    for (const written of ["& ", "  "]) {
      const from = text.indexOf(`${written}${line}\n`) + written.length;
      const last = story.resolveInner(from + line.length, -1);
      expect(last.name, `${written}${line}`).not.toMatch(/^(?:Word|TextChunk|Punctuation)$/);
    }
  });

  test.each(['n = "x"He left.', "n = (1)He left.", "n = if b then 1 else (2)He left.", "n = 1 He left."])("a word that begins no statement after a story line's assignment is an error: %s", (line) => {
    const text = `${STORES}scene start\n  ${line}\nend\n`;
    expect(new LuauUnitCompile(text, NOT_SYNTAX_IN_STORY).cold.map((report) => report.text)).toContainEqual(expect.stringContaining("Incomplete statement"));
  });

  test("a number directly before a word is a malformed number", () => {
    const text = `${inFunction("local n = 0 local s = 1while n < 2 do n = n + 1 end")}\nscene start\nend\n`;
    expect(officialSyntaxErrors(inFunction("local s = 1while n < 2 do n = n + 1 end")).length).toBeGreaterThan(0);
    expect(new LuauUnitCompile(text).cold.map((report) => report.text)).toContainEqual(expect.stringContaining("Malformed number"));
  });

  test("both engines give every character the same scopes", async () => {
    const lines = [...CLOSED_VALUES.flatMap((value, i) => [`local s = ${value}${STATEMENTS[i % STATEMENTS.length]}`, `s = ${value}${STATEMENTS[(i + 7) % STATEMENTS.length]}`]), "local a = ... + 1", "if c then s = if d then(1)else(2)else s = 3 end", `local s = b :: ${"(A) -> ".repeat(80)}Box<number>n = 1`];
    const text = `${lines.map((line, i) => `function f${i}(...)\n  ${line}\nend\n`).join("")}scene start\n${STORY_VALUES.map((value, i) => `  & s = ${value}${STORY_STATEMENTS[i % STORY_STATEMENTS.length]![0]}\n  s = ${value}${STORY_STATEMENTS[(i + 4) % STORY_STATEMENTS.length]![0]}`).join("\n")}\nend\n`;
    const { divergences } = await compareEnginesFull(text);
    expect(divergences.length, formatDivergences(text, divergences)).toBe(0);
  });
});
