import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "../compiler/grammarSnapshot";
import { makeRuntimeStoryFromSource, makeUnrecordedStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function run(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(source, context);
  return { errors: ctx.errorMessages, output: ctx.story.ContinueMaximally() };
}

function play(context: RecordingContext, source: string) {
  const ctx = makeUnrecordedStoryFromSource(source, context);
  const raised: string[] = [];
  ctx.story.onError = (message: string) => raised.push(message);
  return { errors: ctx.errorMessages, raised, output: ctx.story.ContinueMaximally() };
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

const STORE = [
  "store n = 0",
  "store last = 0",
  "store t = {}",
  "store m = 1",
  "function f(v)",
  "  n += 1",
  '  if type(v) == "table" then last = v[1] elseif v ~= nil then last = v end',
  "  return function(w) last = w end",
  "end",
  "function t.f(v) f(v) end",
  "function t:g(v) f(v) end",
  "scene start",
];

const storyLine = (line: string) => [...STORE, `  ${line}`, "  Now {n} {last}.", "end", ""].join("\n");
const armLine = (line: string) => [...STORE, "  cycle", `  | ${line}`, "  | Other.", "  end", "  Now {n} {last}.", "end", ""].join("\n");
const blockLine = (line: string) => [...STORE, "  if n == 0 then", `    ${line}`, "  end", "  Now {n} {last}.", "end", ""].join("\n");

const PLACES: Record<string, (line: string) => string> = {
  "a story line": storyLine,
  "an arm's line": armLine,
  "a keyed arm's line": (line) => [...STORE, "  match n", `  | 0 => ${line}`, "  end", "  Now {n} {last}.", "end", ""].join("\n"),
  "a block's line": blockLine,
};

const STORY_CALLS: [string, string][] = [
  ["f(9)", "Now 1 9.\n"],
  ['f"x"', "Now 1 x.\n"],
  ["f'x'", "Now 1 x.\n"],
  ["f{1}", "Now 1 1.\n"],
  ["f (9)", "Now 1 9.\n"],
  ["t.f(9)", "Now 1 9.\n"],
  ["t:g(9)", "Now 1 9.\n"],
  ["f(1)(2)", "Now 1 2.\n"],
  ["typeof(n)", "Now 0 0.\n"],
  ["f(9) n += 1", "Now 2 9.\n"],
  ["f(9); f(8)", "Now 2 8.\n"],
  ["f(9) f(8)", "Now 2 8.\n"],
  ["f(9) local w = 1", "Now 1 9.\n"],
];

const STORY_TEXT = ["he left.", "x", "x: number", "x, y", "string", "then", "f(9) he left.", "f(9) x", "he left. f(9)", "Hello f(9)"];

describe("what directly follows a declaration's type in a story (I-1647)", () => {
  for (const [place, write] of Object.entries(PLACES)) {
    test.for(STORY_CALLS)(`\`%s\` on ${place} runs as it does after a space`, ([call, shown], context) => {
      expect(run(context, write(`local v: {}${call}`))).toEqual({ errors: [], output: shown });
      expect(run(context, write(`local v: {} ${call}`))).toEqual({ errors: [], output: shown });
    });
  }

  for (const [place, write] of [["a story line", storyLine], ["an arm's line", armLine]] as const) {
    test.for(TYPES)(`a call after the %s type on ${place} runs`, ([, type], context) => {
      expect(run(context, write(`local v: ${type}f(9)`))).toEqual({ errors: [], output: "Now 1 9.\n" });
    });
  }

  for (const [place, write] of [["a story line", storyLine], ["an arm's line", armLine], ["a block's line", blockLine]] as const) {
    test.for([...STORY_TEXT, "return"])(`\`%s\` on ${place} reads as it does after a space`, (text, context) => {
      const adjacent = play(context, write(`local v: (number)${text}`));
      expect(adjacent).toEqual(play(context, write(`local v: (number) ${text}`)));
      expect([...adjacent.errors, ...adjacent.raised]).not.toEqual([]);
      expect(adjacent.output).not.toContain(text);
    });
  }
});
