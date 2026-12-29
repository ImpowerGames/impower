import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { officialSyntaxErrors } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const HEAD = `store n = 0
store m = 5
store log = ""
function pr(v)
  log = log .. tostring(v) .. ";"
  return v
end
`;

const script = (functions: readonly string[]) => {
  const calls = functions.map((_, i) => `  & log = ""\n  & n = 0\n  & f${i}(1)\n  Log {log} n {n}.`);
  return `${HEAD}${functions.map((code, i) => code.replace(" f(", ` f${i}(`)).join("\n")}\nscene start\n${calls.join("\n")}\nend\n`;
};

function play(functions: readonly string[], context: RecordingContext) {
  expect(officialSyntaxErrors(functions.join("\n"))).toEqual([]);
  const { story, errorMessages } = makeRuntimeStoryFromSource(script(functions), context);
  return { errors: errorMessages, output: story.ContinueMaximally().split("\n").slice(0, -1) };
}

const line = (logged: string, n = 0) => `Log ${logged ? `${logged} ` : ""}n ${n}.`;
const played = (...output: string[]) => ({ errors: [], output });

const NAMED = ["number", "number | nil", "nil", "any", "Foo", "Mod.Foo", "(number) -> number", "Foo |\n  number", "Foo\n  --[[z]] | number"];
const OTHER = ["number?", "Foo<number>", "{ k: number }", "typeof(a)"];
const COMMENTS = ["--[[a b]] ", "--[[a b]]", "--[=[a ]] b]=] ", "--[====[a]====] ", "--[[a\n  b]] ", "--[[a\n]]", "-- note\n\n  --[[a]] ", "--[[a]] --[[b]] ", "--[[a]] -- [[ b\n  --[[a]] ", "--[[ then ]] ", "--[=[ | nil ]=]"];
const STATEMENTS: [code: string, logged: string, n?: number][] = [
  ["pr(2)", "2;"],
  ["local z = 2 pr(z)", "2;"],
  ["n = 4", "", 4],
  ["if a then pr(2) end", "2;"],
  ["do pr(2) end", "2;"],
  ["for i = 1, 2 do pr(i) end", "1;2;"],
  ["while n < 1 do n += 1 end", "", 1],
  ["repeat pr(2) until true", "2;"],
  ["local function g() return 2 end pr(g())", "2;"],
  ["(pr)(2)", "2;"],
  ['pr("--[[")', "--[[;"],
  ["pr(`]]`)", "]];"],
];

describe("a statement behind a block comment on the first line below a function's header runs (I-4809)", () => {
  test.for([...NAMED, ...OTHER])("after the return type `%s`", (type, context) => {
    const rows = COMMENTS.map((comment, i) => ({ comment, statement: STATEMENTS[(i + type.length) % STATEMENTS.length]! }));
    const functions = rows.map(({ comment, statement }) => `function f(a): ${type}\n  ${comment}${statement[0]}\n  pr(3)\nend`);
    expect(play(functions, context)).toEqual(played(...rows.map(({ statement: [, logged, n] }) => line(`${logged}3;`, n))));
  });

  test.for(STATEMENTS)("whatever the statement is: `%s`", ([statement, logged, n], context) => {
    const functions = ["--[[a]] ", "--[[a\n]]"].flatMap((comment) => [
      `function f(a): number\n  ${comment}${statement}\nend`,
      `function f(a)\n  local g = function(): number\n  ${comment}${statement} end\n  g()\nend`,
    ]);
    expect(play(functions, context)).toEqual(played(...functions.map(() => line(logged, n))));
  });

  test("a comment that begins on the header's line and closes before a `do`", (context) => {
    expect(play(["function f(a): number --[[a\n]]do pr(2) end\n  pr(3)\nend"], context)).toEqual(played(line("2;3;")));
  });
});

const AFTER_A_TYPE: [code: string, logged: string, n?: number][] = [
  ["local x: number\n  --[[c]] pr(2)", "2;"],
  ["local x: number\n  --[[c\n  ]]pr(2)", "2;"],
  ["local x = m :: number\n  --[[c]] pr(x)", "5;"],
  ["local x = m :: number\n  --[[c]] for i = 1, 2 do pr(i) end", "1;2;"],
  ["n = 1 :: number\n  --[[c]] n = 4", "", 4],
  ["n = 1 :: number?\n  --[[c]] n += 4", "", 5],
  ["n = 1 :: number?\n  --[[c\n  ]] n += 4", "", 5],
  ["type T = number\n  --[[c]] pr(2)", "2;"],
];

describe("so does one after another type that ends in a name", () => {
  test.for(AFTER_A_TYPE)("`%s`", ([code, logged, n], context) => {
    expect(play([`function f(a)\n  ${code}\nend`], context)).toEqual(played(line(logged, n)));
  });
});

const GOING_ON: [code: string, logged: string, n?: number][] = [
  ["function f(a): number |\n  --[[c]] Foo\n  pr(2)\nend", "2;"],
  ["function f(a): Foo\n  --[[c]] | number\n  pr(2)\nend", "2;"],
  ["function f(a): Foo\n  --[[c\n  ]] | number\n  pr(2)\nend", "2;"],
  ["function f(a): Foo\n  --[[c]] <number>\n  pr(2)\nend", "2;"],
  ["function f(a): number\n  --[[c]]\n  pr(2)\nend", "2;"],
  ["function f(a: number\n  --[[c]]) pr(2) end", "2;"],
  ["function f(a)\n  local x: number\n  --[[c]] = 2 pr(x)\nend", "2;"],
  ["function f(a)\n  local x = m :: number\n  --[[c]] + 1 pr(x)\nend", "6;"],
  ["function f(a)\n  n = m :: number\n  --[[c]] + 1\nend", "", 6],
  ["function f(a)\n  if m :: number\n  --[[c]] then pr(2) end\nend", "2;"],
  ["function f(a)\n  if m == 1 then n = 1 :: number\n  --[[c]] else n = 2 end\nend", "", 2],
  ["function f(a)\n  while n < 1 :: number\n  --[[c]] do n += 1 end\nend", "", 1],
];

describe("a type or a value goes on over such a comment", () => {
  test.for(GOING_ON)("`%s`", ([code, logged, n], context) => {
    expect(play([code], context)).toEqual(played(line(logged, n)));
  });
});

describe("a statement that is read as part of a function's header is reported", () => {
  const DROPPED = "function f(a): Mod.\n  Foo\n  pr(2)\n  pr(3)\nend";
  const headerReports = (code: string) => {
    const text = script([code]);
    const compiler = testCompiler();
    compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const lines = text.split("\n");
    return Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d) => d.code === "statement-in-function-header")
      .map((d) => lines[d.range.start.line]!.slice(d.range.start.character));
  };

  test.each([
    ["a function", DROPPED],
    ["a function value", `function f(a)\n  local g = ${DROPPED.replace(" f(", "(")}\n  g(1)\nend`],
    ["a function in a function", `function f(a)\n  local ${DROPPED.replace(" f(", " g(")}\n  g(1)\nend`],
    ["a function in a table", `function f(a)\n  local t = {}\n  ${DROPPED.replace(" f(", " t.g(")}\n  t.g(1)\nend`],
  ])("in %s", (_, code) => {
    expect(headerReports(code)).toEqual(["pr(2)"]);
  });

  test("a header that Luau refuses keeps Luau's errors alone", () => {
    const code = "function f(b: ...number): Mod.\n  Foo\n  pr(2)\n  pr(3)\nend";
    expect(officialSyntaxErrors(code)).not.toEqual([]);
    expect(headerReports(code)).toEqual([]);
  });

  test("a header that is read whole gives none", () => {
    for (const type of [...NAMED, ...OTHER]) expect(headerReports(`function f(a): ${type}\n  --[[c]] pr(2)\nend`), type).toEqual([]);
  });
});

describe("the editors", () => {
  test("read the same scopes", async () => {
    const functions = [...NAMED, ...OTHER].flatMap((type, i) => COMMENTS.map((comment, j) => `function f${i}_${j}(a): ${type}\n  ${comment}${STATEMENTS[(i + j) % STATEMENTS.length]![0]}\nend`));
    const others = [...AFTER_A_TYPE.map(([code]) => `function f(a)\n  ${code}\nend`), ...GOING_ON.map(([code]) => code)];
    const result = await compareEnginesFull(`${[...functions, ...others].join("\n")}\nscene start\n  Done.\nend\n`);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });

  test.each([
    ["function f(): number\n  ", "--[[a]] pr", "(2)\nend\n"],
    ["function f(): number\n--[[a\n", "]]do", " pr(2) end\nend\n"],
    ["function f(): number\n  --[[a]] ", "| nil", "\n  pr(2)\nend\n"],
    ["function f()\n  n = 1 :: number\n  ", "--[[a]] ", "n = 2\nend\n"],
  ])("read an edited line as a new parse does: %j", (before, typed, after) => {
    const [head, tail] = [`${HEAD}${before}`, `${after}scene start\n  Done.\nend\n`];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    editor.replace(head.length, head.length + 2, "");
    expectParity(editor.registry, URI, editor.text, "the first two characters removed");
  });
});
