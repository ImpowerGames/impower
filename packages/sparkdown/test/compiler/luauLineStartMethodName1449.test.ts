import { describe, expect, test } from "vitest";
import type { SyntaxNode } from "@lezer/common";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { inPositionOrder, officialErrorList, officialErrorsInReportOrder } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";
import { dumpTree, parseSource, stripAnsi } from "./grammarSnapshot";
import { messageOf, NOT_SYNTAX } from "./luauSyntaxReadings";
import { recordedScript, type RecordingContext } from "../program/programHarness";

const URI = "inmemory:///main.sd";
const HEADER = "function run()\n  ";
const FOOTER = "\nend\n";
const STORY = "After {run()}.\n";

function newCompiler(text: string): SparkdownCompiler {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
}

function errorsOf(compiler: SparkdownCompiler): string[] {
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  return inPositionOrder(
    (program.diagnostics?.[URI] ?? [])
      .filter((d) => d.severity === DiagnosticSeverity.Error && !NOT_SYNTAX.some((pattern) => pattern.test(messageOf(d))))
      .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${messageOf(d)}`),
  );
}

function positionAt(text: string, offset: number) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines[lines.length - 1]!.length };
}

const PADDING = "function padding()\n  local p = 0\nend\n";

function expectIncrementalEqualsCold(text: string): void {
  const padded = PADDING + text;
  for (const [offset, removed, insert] of [
    [padded.indexOf("0"), 1, "10000000000"],
    [padded.indexOf("local p"), 0, "    "],
  ] as const) {
    const compiler = newCompiler(padded);
    compiler.compile({ textDocument: { uri: URI } } as never);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: positionAt(padded, offset), end: positionAt(padded, offset + removed) }, text: insert }],
    } as never);
    const edited = padded.slice(0, offset) + insert + padded.slice(offset + removed);
    expect(errorsOf(compiler), `after ${JSON.stringify(insert)}`).toEqual(errorsOf(newCompiler(edited)));
  }
}

function topLevelAt(text: string, offset: number): SyntaxNode | null {
  let node = parseSource(text).topNode.firstChild;
  while (node && node.to <= offset) node = node.nextSibling;
  return node;
}

const METHOD_NAME = (word: string) => `Expected identifier when parsing method name, got '${word}'`;

const CASES: Record<string, [form: string, word: string | null, closesAt?: string, readAs?: string][]> = {
  "a reserved word on the line after its receiver": [
    ["local t = {}\n  local b = (t)\n    :end", "end"],
    ["local b = f()\n    :function", "function"],
    ["local t = {}\n  local b = t\n    :end", "end"],
    ["local t = {}\n  local b = (t)\n    : --[[c]] end", "end"],
    ["local t = {}\n  t.a = (t)\n    :end", "end"],
    ["local t = {}\n  return (t)\n    :end", "end"],
    ["local t = {}\n  f(t\n    :end)", "end"],
    ["local t = {}\n  print(t)\n    :end", "end"],
    ["local t = {}\n  (t)\n    :end", "end"],
    ["local t = {}\n  local b = t\n    :if", "if"],
    ["local t = {}\n  local b = t\n    :end()", "end"],
    ["local t = {}\n  local b = (t)\n    :end\n    :foo()", "end"],
    ["local t = {}\n  local b = (t)\n    :end 'a'", "end"],
    ["local t = {}\n  local b = (t)\n    :end\n  local c = 1", "end"],
    ["local t = {}\n  repeat\n    local b = t\n      :until\n  until t", "until"],
    ["local t = {}\n  local b = (t) -- c\n    :end", "end"],
    ["local t = {}\n  local b = (t)\n    -- c\n    :end", "end"],
    ["local t = {}\n  local b = (t)\n\n    :end", "end"],
    ["local t = {}\n  local b = (t)\n    : --[=========[c]=========] end", "end"],
    ["local t = {}\n  local b = (t) -- local x\n    :end", "end"],
    ["local b = f() -- local x\n    :function", "function"],
    ["local t = {}\n  local b = (t) -- store x\n    :end", "end"],
    ["local b = f() -- function fake()\n    :end", "end"],
    ["local t = {}\n  local b = (t) -- local function g()\n    :end", "end"],
    ["local t = {}\n  local b = (t) --[[c]] -- local x\n    :end", "end"],
    ['local s = "a" local b = (t) -- local x\n    :end', "end"],
    ["local t = {}\n  local b = t[1]\n    :end", "end"],
    [")\n    :function", "function"],
    [")\n    :end", "end"],
    ["local t = {}\n  local s = [[x]] local b = (t)\n    :end", "end"],
    ["local t = {}\n  local b = {t\n    :end}", "end"],
    ["local t = {}\n  local b = { c = (t)\n    :end, d = 1 }", "end"],
    ["g(function()\n    local b = (t)\n      :end\n  end)", "end"],
    ["type function t()\n    local b = (t)\n      :end\n  end", "end"],
    ["local t = {}\n  while t\n    :end do end", "end"],
    ["local t = {}\n  for k in t\n    :end do end", "end"],
    ["local t = {}\n  if t then\n    :end\n  end", "end"],
    ["x = 1\n  :end", "end"],
    ["local t = {}\n  t[1] += t\n    :end", "end"],
    ["local t = {}\n  local x = t\n  : end", "end"],
    ["local x: T\n  :end", "end"],
    ["local function f(): T\n    :end\n  end", "end"],
    ["local function f(): (number)\n    :end\n  end", "end"],
    ["local t = {}\n  local x --[[ a\n  b ]] = t\n    :end", "end"],
    ["local t = {}\n  local x --[[ a\n  b ]]=t\n    :end", "end"],
    ["local t = {}\n  local x --[[ a\n  b ]]: number = t\n    :end", "end"],
    ["local t = {}\n  local x\n  --[[ a\n  b ]] = t\n    :end", "end"],
    ["local t = {}\n  local function f() --[[ a\n  b ]] print(t)\n    :end\n  end", "end"],
    ["local t = {}\n  local function f()\n    --[[ a\n  b ]]print(t)\n    :end\n  end", "end"],
  ],
  "well-formed code the same rules read": [
    ["local t = {}\n  local b = (t)\n    :foo()", null],
    ["local t = {}\n  local b = t\n    :foo()", null],
    ["local t = {}\n  print(t)\n    :foo()", null],
    ["local t = {}\n  (t)\n    :foo()", null],
    ["local t = {}\n  local b = (t)\n    : --[=========[c]=========] foo()", null],
    ["local x\n  : number = 1", null],
    ["local function f()\n    : number\n    return 1\n  end", null],
    ["local x = 1\n  local y\n  print(x)", null],
    ["local function f()\n\n    print(1)\n  end", null],
    ["local function f()\n    -- c\n    print(1)\n  end", null],
    ["local x\n  --[[c]] print(1)\n  print(2)", null],
    ["local function f()\n    --[[c]] print(1)\n  end", null],
    ["local x\n  --[[ a\n  b ]] print(1)\n  print(2)", null],
    ["local function f() --[====[c]====] print(1)\n  end", null],
    ["local function f() --[[a\n b]] print(1)\n  end", null],
    ["local x --[[ a\n  b ]] print(1)\n  print(2)", null],
    ["local x --[[ a\n  b ]]print(1)\n  print(2)", null],
    ["local x\n  --[[ a\n  b ]]print(1)\n  print(2)", null],
    ["local x\n  --[[ a\n  b ]] y = 2", null],
    ["local x\n  --[[ a\n  b ]] --[[c]] print(1)", null],
    ["local x --[=[ a ]]\n  b ]=] = 1", null],
    ["local x\n  --[[ a\n  b ]]: number = 1", null],
    ["local function f()\n    --[[ a\n b ]] print(1)\n  end", null],
    ["local function f()\n    --[[ a\n b ]]print(1)\n  end", null],
    ["local function f() --[[ a\n b ]] end", null],
    ["local function f() --[[ a\n b ]]end", null],
    ["local function f()\n    --[[ a\n b ]]: number return 1 end", null],
    ["type function f() --[[ a\n b ]] return 1\n  end", null],
  ],
  "a header's keyword after a line-start colon": [
    ["local t = {}\n  while t\n    :do end", null],
    ["local t = {}\n  while t\n    : --[=========[c]=========] do end", null],
    ["local t = {}\n  if t\n    : --[=========[c]=========] then end", null],
    ["local t = {}\n  local b = t\n    :do", null],
    ["local t = {}\n  local b = t\n    :then", null],
  ],
  "a type's colon at a line's start": [
    ["local function f()\n    : end\n  end", null, "local function f()\n    : end\n  end"],
    ["type function t()\n    : end\n  end", null, "type function t()\n    : end\n  end"],
    ["local g = function()\n    : end\n  end", null, "local g = function()\n    : end\n  end"],
    ["function f()\n    : end\n  end", null, "function f()\n    : end\n  end"],
    ["local t = {}\n  function t:m()\n    : end\n  end", null, "local t = {}\n  function t:m()\n    : end\n  end"],
    ["local function f() -- c\n    : end\n  end", null, "local function f() -- c\n    : end\n  end"],
    ["local function f() --[[c]]\n    : end\n  end", null, "local function f() --[[c]]\n    : end\n  end"],
    ["local function f()\n    -- c\n    : end\n  end", null, "local function f()\n    -- c\n    : end\n  end"],
    ["local function f()\n    : --[=========[c]=========] end\n  end", null, "local function f()\n    : --[=========[c]=========] end\n  end"],
    ["local function f(a: (number) -> number)\n    : end\n  end", null, "local function f(a: (number) -> number)\n    : end\n  end"],
    ["local function f(a: ((number) -> number) -> number)\n    : end\n  end", null, "local function f(a: ((number) -> number) -> number)\n    : end\n  end"],
    ["local function f(a: (((number) -> number) -> number) -> number)\n    : end\n  end", null, "local function f(a: (((number) -> number) -> number) -> number)\n    : end\n  end"],
    ["local --[[c]] function k(x: number)\n    : end\n  end", null, "local --[[c]] function k(x: number)\n    : end\n  end"],
    ['local s = "--" local function f()\n    : end\n  end', null, 'local s = "--" local function f()\n    : end\n  end'],
    ['local s = "--" local x\n  : end', null, 'local s = "--" local x\n  : end'],
    ["local b = (t) --[[c]] local x\n  : end", null, "local b = (t) --[[c]] local x\n  : end"],
    ["local function f(a --[[ ( ]] )\n    : end\n  end", null, "local function f(a --[[ ( ]] )\n    : end\n  end"],
    ['local function f(a: ")")\n    : end\n  end', null, 'local function f(a: ")")\n    : end\n  end'],
    ["local function f(a: ((((number) -> number) -> number) -> number) -> number)\n    : end\n  end", null, "local function f(a: ((((number) -> number) -> number) -> number) -> number)\n    : end\n  end"],
    ["local s = [[--]] local x\n  : end", null, "local s = [[--]] local x\n  : end"],
    ['local s = "a\\"--" local x\n  : end', null, 'local s = "a\\"--" local x\n  : end'],
    ['local s = "a\\"--" local function f()\n    : end\n  end', null, 'local s = "a\\"--" local function f()\n    : end\n  end'],
    ["local x\n  --[[c]]\n  : end", null, "local x\n  --[[c]]\n  : end"],
    ["local function f() --[====[c]====]\n    : end\n  end", null, "local function f() --[====[c]====]\n    : end\n  end"],
    ["local function f() --[[a\n b]]\n    : end\n  end", null, "local function f() --[[a\n b]]\n    : end\n  end"],
    ["local function f()\n    --[====[c]====]\n    : end\n  end", null, "local function f()\n    --[====[c]====]\n    : end\n  end"],
    ["local x --[====[c]====]\n  : end", null, "local x --[====[c]====]\n  : end"],
    ["local x --[[a\n b]]\n  : end", null, "local x --[[a\n b]]\n  : end"],
    ["local x\n  --[====[c]====]\n  : end", null, "local x\n  --[====[c]====]\n  : end"],
    ["local function f()\n    --[[c]]\n    : end\n  end", null, "local function f()\n    --[[c]]\n    : end\n  end"],
    ['local t = {}\n  t["k"] = 1 local x\n  : end', null, 'local t = {}\n  t["k"] = 1 local x\n  : end'],
    ["local x\n  : end", null, "local x\n  : end"],
    ["local a,\n    b\n  : end", null, "local a,\n    b\n  : end"],
    ["local x, y\n  : end", null, "local x, y\n  : end"],
    ["local x -- c\n  : end", null, "local x -- c\n  : end"],
    ["local x --[[c]]\n  : end", null, "local x --[[c]]\n  : end"],
    ["local a, b -- c\n  : end", null, "local a, b -- c\n  : end"],
    ["local x\n  -- c\n  : end", null, "local x\n  -- c\n  : end"],
    ["local x\n\n  : end", null, "local x\n\n  : end"],
    ["local x\n  : --[=========[c]=========] end", null, "local x\n  : --[=========[c]=========] end"],
    ["local function f() --[=[ a ]]\n    ]=]\n    : end\n  end", null, "local function f() --[=[ a ]]\n    ]=]\n    : end\n  end"],
    ["local x --[=[ a ]]\n    ]=]\n  : end", null, "local x --[=[ a ]]\n    ]=]\n  : end"],
    ["local x --[===[ a ]==]\n    ]===]\n  : end", null, "local x --[===[ a ]==]\n    ]===]\n  : end"],
    ["local function f()\n    --[[ a\n    b ]]\n    : end\n  end", null, "local function f()\n    --[[ a\n    b ]]\n    : end\n  end"],
    ["local x\n  --[[ a\n  b ]]\n  : end", null, "local x\n  --[[ a\n  b ]]\n  : end"],
    ["local x\n  --[[c]] --[[ a\n  b ]] -- d\n  : end", null, "local x\n  --[[c]] --[[ a\n  b ]] -- d\n  : end"],
    ["local x\n  --[[ a\n  b ]] --[[ c\n  d ]]\n  : end", null, "local x\n  --[[ a\n  b ]] --[[ c\n  d ]]\n  : end"],
    ["local x\n  --[[ a\n  b ]] : end", null, "local x\n  --[[ a\n  b ]] : end"],
    ["local function f()\n    --[[ a\n    b ]] : end\n  end", null, "local function f()\n    --[[ a\n    b ]] : end\n  end"],
    ["type function f()\n    --[[ a\n    b ]]\n    : end\n  end", null, "type function f()\n    --[[ a\n    b ]]\n    : end\n  end"],
    ["for k\n  : in pairs({}) do end", null],
  ],
  "a `store` target's type after a colon, read as a `local` target's": [
    ["store x\n    : end", null, "store x\n    : end", "local x\n    : end"],
  ],
  "a header whose list spans lines, or that has none": [
    ["local function f(\n      a: number)\n    : end\n  end", null, "local function f(\n      a: number)\n    : end\n  end"],
    ["local function g\n    : end\n  end", null, "local function g\n    : end\n  end", "local function g()\n    : end\n  end"],
    ["local function g -- c\n    : end\n  end", null, "local function g -- c\n    : end\n  end", "local function g() -- c\n    : end\n  end"],
    ["local function g\n    print(1)\n  end", null, undefined, "local function g()\n    print(1)\n  end"],
    ["local function g\n  end", null, undefined, "local function g()\n  end"],
    ["function t.\n  end", null],
    ["function t. -- c\n  end", null],
    ["function -- c\n  end", null],
    ["function --[[c]]\n  end", null],
    ["function --[[ a\n b ]]\n  end", null],
    ["local function -- c\n  end", null],
    ["local f = function -- c\n  end", null],
    ["local f = function --[[c]]\n  end", null],
    ["local f = function --[[ a\n b ]]\n    print(1)\n  end", null],
  ],
};

describe("many comments around a carried line break parse quickly", () => {
  const comments = "--[[a]]    ".repeat(30);
  test.each([
    ["before a declaration's value", `function g()\n  local ${comments}x = 1\nend\n`],
    ["after a declaration's target", `function g()\n  local x ${comments}\n  : end\nend\n`],
    ["between a declaration's targets", `function g()\n  local a, ${comments}b ${comments}\nend\n`],
    ["after a header's parameter list", `function g() ${comments}\n  print(1)\nend\n`],
    ["before a header", `function g()\n  local ${comments}function k(x)\n  end\nend\n`],
    ["after a body line", `function g()\n  print(t) ${comments}\n  print(t)\nend\n`],
  ])("%s", (_name, source) => {
    parseSource("function g()\n  local x\nend\n");
    const started = performance.now();
    parseSource(source);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("a statement on the line where a carried comment closes runs", () => {
  test.for([
    "function f(t) --[[ a\n b ]] t.n = 5\n  return t.n\nend",
    "function f(t) --[[ a\n b ]]t.n = 5\n  return t.n\nend",
    "function f(t)\n  --[[ a\n b ]] t.n = 5\n  return t.n\nend",
    "function f(t)\n  --[[ a\n b ]]t.n = 5\n  return t.n\nend",
    "function f(t)\n  local x --[[ a\n b ]] t.n = 5\n  return t.n\nend",
    "function f(t)\n  local x\n  --[[ a\n b ]]t.n = 5\n  return t.n\nend",
    "function f(t)\n  local x --[[ a\n b ]] = 5\n  return x\nend",
    "function f(t)\n  local x\n  --[[ a\n b ]]: number = 5\n  return x\nend",
  ])("%j", (declaration, context) => {
    const story = recordedScript(`${declaration}\n\nscene start\n  {f({ n = 0 })}\nend\n`, context as unknown as RecordingContext);
    expect(story.ContinueMaximally()).toBe("5\n");
  });
});

describe("`function` as a `store` target's type gets the error a `local` target's gets", () => {
  test.each(["x\n    :function\n  end", "x: function\n  end", "x: number | function\n  end"])("%j", (target) => {
    const official = officialErrorList(`${HEADER}local ${target}${FOOTER}`);
    expect(official.join("\n")).toContain("Using 'function' as a type annotation is not supported");
    expect(errorsOf(newCompiler(`${HEADER}store ${target}${FOOTER}`))).toEqual(official);
  });
});

describe("a reserved word read as a method's name on the line after its receiver (I-1449)", () => {
  for (const [name, forms] of Object.entries(CASES)) {
    describe(name, () => {
      for (const [form, word, closesAt, readAs] of forms) {
        const luau = `${HEADER}${form}${FOOTER}`;
        const text = `${luau}${STORY}`;
        const official = officialErrorList(`${HEADER}${readAs ?? form}${FOOTER}`);
        test(`${JSON.stringify(form)}: the function ends where Luau ends it`, () => {
          const tree = stripAnsi(dumpTree(text));
          expect(tree, tree).not.toContain("ERROR_INCOMPLETE");
          const fn = parseSource(text).topNode.firstChild!;
          const end = closesAt === undefined ? luau.length - 1 : HEADER.length + closesAt.length;
          expect([fn.name, fn.from, fn.to], tree).toEqual(["LuauFunctionDefinition", 0, end]);
          if (closesAt !== undefined) return;
          const story = topLevelAt(text, luau.length);
          const control = topLevelAt(`${HEADER}x = 1${FOOTER}${STORY}`, `${HEADER}x = 1${FOOTER}`.length);
          expect([story?.name, story?.from]).toEqual([control?.name, luau.length]);
        });
        test(`${JSON.stringify(form)}: Luau's errors at Luau's ranges`, () => {
          if (word === null) {
            if (name.startsWith("well-formed")) expect(official).toEqual([]);
          } else {
            expect(official.some((e) => e.endsWith(METHOD_NAME(word))), official.join("\n")).toBe(true);
          }
          const errors = errorsOf(newCompiler(text));
          expect(errors, stripAnsi(dumpTree(text))).toEqual(official);
          const first = officialErrorsInReportOrder(`${HEADER}${readAs ?? form}${FOOTER}`)[0];
          if (first !== undefined) expect(errors).toContain(first);
        });
        test(`${JSON.stringify(form)}: engines agree`, async () => {
          const result = await compareEnginesFull(text);
          expect(result.divergences, formatDivergences(text, result.divergences)).toEqual([]);
        });
        test(`${JSON.stringify(form)}: an incremental compile reports what a cold one does`, () => {
          expectIncrementalEqualsCold(text);
        });
      }
    });
  }
});
