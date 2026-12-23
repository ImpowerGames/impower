import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import { checkLuau } from "../luau-conformance/typecheckTestHarness";

function run(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  return { errors: ctx.errorMessages, output: ctx.story.ContinueMaximally() };
}

function body(lines: string[]): string {
  return `function f()\n${lines.map((l) => `  ${l}\n`).join("")}end\nscene start\n  Value {f()}.\nend\n`;
}

describe("a block comment spanning lines after a type, with a call after its close", () => {
  test.for([
    ["typed local", body(["local w: number --[[a", "b]] display(1)", "w = 5", "return w"])],
    [
      "return type",
      `function f(): number --[[a\n  b]] display(1)\n  return 5\nend\nscene start\n  Value {f()}.\nend\n`,
    ],
    ["optional type", body(["local w: number? --[[a", "b]] display(1)", "w = 5", "return w"])],
    ["table type", body(["local w: {number} --[[a", "b]] display(1)", "w = {5}", "return w[1]"])],
    ["union type", body(["local w: number | string --[[a", "b]] display(1)", "w = 5", "return w"])],
    ["type declaration", body(["type A = number --[[a", "b]] display(1)", "local w: A = 5", "return w"])],
    ["comment level", body(["local w: number --[==[a", "b]==] display(1)", "w = 5", "return w"])],
    ["another comment before the call", body(["local w: number --[[a", "b]] --[[c]] display(1)", "w = 5", "return w"])],
  ] as const)("%s runs the call", ([_name, source], context) => {
    expect(run(context, source)).toEqual({ errors: [], output: "Value 15.\n" });
  });

  test.for([
    ["typed local, comment on one line", body(["local w: number --[[a b]] display(1)", "w = 5", "return w"])],
    [
      "return type, comment on one line",
      `function f(): number --[[a b]] display(1)\n  return 5\nend\nscene start\n  Value {f()}.\nend\n`,
    ],
  ] as const)("control: %s", ([_name, source], context) => {
    expect(run(context, source)).toEqual({ errors: [], output: "Value 15.\n" });
  });
});

describe("a block comment spanning lines after a type, with code right after its close", () => {
  test.for([
    ["typed local", body(["local w: number --[[a", "b]]display(1)", "w = 5", "return w"])],
    [
      "return type",
      `function f(): number --[[a\n  b]]display(1)\n  return 5\nend\nscene start\n  Value {f()}.\nend\n`,
    ],
    ["optional type", body(["local w: number? --[[a", "b]]display(1)", "w = 5", "return w"])],
    ["table type", body(["local w: {number} --[[a", "b]]display(1)", "w = {5}", "return w[1]"])],
    ["union type", body(["local w: number | string --[[a", "b]]display(1)", "w = 5", "return w"])],
    ["type declaration", body(["type A = number --[[a", "b]]display(1)", "local w: A = 5", "return w"])],
    ["comment level", body(["local w: number --[==[a", "b]==]display(1)", "w = 5", "return w"])],
    ["a parenthesized call", body(["local w: number --[[a", "b]](display)(1)", "w = 5", "return w"])],
  ] as const)("%s runs the call", ([_name, source], context) => {
    expect(run(context, source)).toEqual({ errors: [], output: "Value 15.\n" });
  });

  test.for([
    ["a union member", body(["local w: number --[[a", "b]]|string", "w = 5", "return w"]), "Value 5.\n"],
    ["a value", body(["local w: number --[[a", "b]]= 5", "return w"]), "Value 5.\n"],
    ["another target", body(["local w: number --[[a", "b]], v = 5, 6", "return w + v"]), "Value 11.\n"],
  ] as const)("%s right after the close continues the declaration", ([_name, source, output], context) => {
    expect(run(context, source)).toEqual({ errors: [], output });
  });
});

describe("a block comment spanning lines after a type, with the type or declaration going on", () => {
  test.for([
    ["a union member after the close", body(["local w: number --[[a", "b]] | string", "w = 5", "return w"]), "Value 5.\n"],
    ["a union member on the next line", body(["local w: number --[[a", "b]]", "| string", "w = 5", "return w"]), "Value 5.\n"],
    ["the optional suffix after the close", body(["local w: number --[[a", "b]] ? = 5", "return w"]), "Value 5.\n"],
    ["a value after the close", body(["local w: number --[[a", "b]] = 5", "return w"]), "Value 5.\n"],
    ["another target after the close", body(["local w: number --[[a", "b]], v = 5, 6", "return w + v"]), "Value 11.\n"],
    ["a line comment after the close", body(["local w: number --[[a", "b]] -- c", "w = 5", "return w"]), "Value 5.\n"],
    [
      "a parameter after the close",
      `function f(a: number --[[a\n  b]], c: number)\n  return a + c\nend\nscene start\n  Value {f(2, 3)}.\nend\n`,
      "Value 5.\n",
    ],
  ] as const)("%s", ([_name, source, output], context) => {
    expect(run(context, source)).toEqual({ errors: [], output });
  });
});

describe("a block comment spanning lines after an operator or comma", () => {
  test.for([
    ["type declaration's =", body(["type A = --[[c", "]] number", "local w: A = 5", "return w"]), "Value 5.\n"],
    ["annotation's :", body(["local w: --[[c", "]] number = 5", "return w"]), "Value 5.\n"],
    ["declaration's comma", body(["local a, --[[c", "]] b = 1, 4", "return a + b"]), "Value 5.\n"],
    ["type declaration's =, with the type right after the close", body(["type A = --[[c", "]]number", "local w: A = 5", "return w"]), "Value 5.\n"],
    ["annotation's :, with the type right after the close", body(["local w: --[[c", "]]number = 5", "return w"]), "Value 5.\n"],
    ["declaration's comma, with the target right after the close", body(["local a, --[[c", "]]b = 1, 4", "return a + b"]), "Value 5.\n"],
  ] as const)("%s keeps the type or target after the close", ([_name, source, output], context) => {
    expect(run(context, source)).toEqual({ errors: [], output });
  });
});

test("a type name continued on the line after the close keeps its qualifier", (context) => {
  const source = `function f(): types --[[a\nb]]\n.Button\n  return 15\nend\nscene start\n  Qualifier {f()}.\nend\n`;
  expect(run(context, source)).toEqual({ errors: [], output: "Qualifier 15.\n" });
});

describe("closing brackets before code", () => {
  const syntax = (source: string) =>
    checkLuau(source).syntaxDiagnostics.map((d) => [d.line, d.column, d.endLine, d.endColumn, d.message]);

  test.each([
    ["a typed local's comment", `function f()\n  local w: number --[[a\n  b]]display(1)\n  return 5\nend\n`],
    ["a return type's comment", `function f(): number --[[a\n  b]]display(1)\n  return 5\nend\n`],
  ])("that close %s are not reported", (_name, source) => {
    expect(syntax(source)).toEqual([]);
  });

  test.each([
    ["in a function body", `function f()\n]]display(1)\n  return 15\nend\n`, 1, 0],
    ["right after a function header", `function f()]]display(1)\n  return 15\nend\n`, 0, 12],
    ["in a parameter list", `function f(a: number, ]]b)\n  return 15\nend\n`, 0, 22],
  ] as const)("%s with no comment before them are reported", (_name, source, line, column) => {
    expect(syntax(source)).toEqual([
      [line, column, line, column + 1, "Expected identifier when parsing expression, got ']'"],
    ]);
  });
});

test("an unfinished block comment after a type is reported", (context) => {
  const { errors } = run(context, body(["local w: number --[[a", "b"]));
  expect(errors).toContain(
    "Expected identifier when parsing expression, got unfinished comment",
  );
});
