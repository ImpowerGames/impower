import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "../compiler/grammarSnapshot";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function run(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  return { errors: ctx.errorMessages, output: ctx.story.ContinueMaximally() };
}

function typeNames(source: string): string[] {
  return [...stripAnsi(dumpTree(source)).matchAll(/LuauTypeName_c3 \[[^\]]*\][^"\n]*"([^"\n]*)"/g)].map((match) => match[1]!);
}

function returnType(type: string): string {
  return `store a = 1\nfunction f(): ${type}a = 9\nreturn a\nend\nscene start\n  Value {f()}.\nend\n`;
}

function body(lines: string[]): string {
  return `store a = 1\nfunction f()\n${lines.map((line) => `  ${line}\n`).join("")}  return a\nend\nscene start\n  Value {f()}.\nend\n`;
}

const TYPES = [
  ["table", "{}"],
  ["array", "{number}"],
  ["optional", "number?"],
  ["optional table", "{}?"],
  ["union", "string | {}"],
  ["union without spaces", "string|{}"],
  ["union that ends in an optional", "string | number?"],
  ["intersection", "{} & {}"],
  ["parenthesized", "(number)"],
  ["function", "() -> ()"],
  ["function returning a table", "(n: number) -> {}"],
  ["generic", "T<number>"],
  ["qualified generic", "m.T<number>"],
  ["nested generic", "T<T<number>>"],
  ["double-quoted string", '"x"'],
  ["single-quoted string", "'x'"],
  ["typeof", "typeof(1)"],
] as const;

describe("a statement whose name directly follows a complete type (I-1647)", () => {
  test.for(TYPES)("after the %s type of a return type", ([, type], context) => {
    const source = returnType(type);
    expect(typeNames(source)).not.toContain("a");
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });

  test.for(TYPES)("after the %s type of a local", ([, type], context) => {
    const source = body([`local v: ${type}a = 9`]);
    expect(typeNames(source)).not.toContain("a");
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });

  test.for(TYPES)("after the %s type of a type declaration", ([, type], context) => {
    const source = body([`type V = ${type}a = 9`]);
    expect(typeNames(source)).not.toContain("a");
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });

  test.for(TYPES)("after the %s type of a cast", ([, type], context) => {
    const source = body([`local v = nil :: ${type}a = 9`]);
    expect(typeNames(source)).not.toContain("a");
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });

  test.for([
    ["a union member line of a return type", "store a = 1\nfunction f(): {}\n| {}a = 9\nreturn a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["an indented union member line of a return type", "store a = 1\nfunction f(): {}\n  | {}a = 9\nreturn a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["an intersection member line of a return type", "store a = 1\nfunction f(): {}\n& {}a = 9\nreturn a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a union member line in a body", body(["type V = {}", "| {}a = 9"])],
    ["an intersection member line in a body", body(["type V = {}", "& {}a = 9"])],
    ["a member line that ends in an optional", body(["type V = {}", "| number?a = 9"])],
    ["a return type whose type arguments close in column 0", "store a = 1\nfunction f(): T<\n  number\n>a = 9\n  return a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a local whose type arguments close in column 0", "store a = 1\nfunction f()\n  local v: T<\n  number\n>a = 9\n  return a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a call", "store a = 1\nfunction set()\n  a = 9\nend\nfunction f(): {}set()\nreturn a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a return type, a `return`", "store a = 1\nfunction f(): {}return 9\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a return type, a `local`", "store a = 1\nfunction f(): {}local b = 9 return b\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a return type, a block", "store a = 1\nfunction f(): {}do a = 9 end return a\nend\nscene start\n  Value {f()}.\nend\n"],
    ["a compound assignment", body(["local v: {}a += 8"])],
    ["a field assignment", body(["local t = {n = 1}", "local v: {}t.n = 9", "a = t.n"])],
    ["a story line's declaration", "store a = 1\nscene start\n  & local v: {}a = 9\n  Value {a}.\nend\n"],
    ["a story line's union", "store a = 1\nscene start\n  & local v: {} | {}a = 9\n  Value {a}.\nend\n"],
    ["a story line's cast", "store a = 1\nscene start\n  & local v = nil :: {}a = 9\n  Value {a}.\nend\n"],
  ] as const)("after %s", ([, source], context) => {
    expect(typeNames(source).filter((name) => name !== "V" && name !== "T")).toEqual([]);
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });

  test.for([
    ["a union whose operator ends a line", "store a = 1\nfunction f(): {} |\n  number\n  a = 9\n  return a\nend\nscene start\n  Value {f()}.\nend\n", []],
    ["a comment before a type", body(["local v: --[[c]]T = 9", "a = v"]), ["T"]],
    ["a function type without spaces", body(["local v: ()->T = nil", "a = 9"]), ["T"]],
  ] as const)("%s keeps its type", ([, source, names], context) => {
    expect(typeNames(source)).toEqual(names);
    expect(run(context, source)).toEqual({ errors: [], output: "Value 9.\n" });
  });
});
