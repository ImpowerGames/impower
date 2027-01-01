import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const INDENTS = ["", "  "] as const;

function storyOf(bodies: string[]): string {
  const calls = bodies.map((_, i) => `{f${i}()}`).join(", ");
  const functions = bodies.map((body, i) => `function f${i}()\n${body}end\n`).join("");
  return `scene start\n  Values ${calls}.\n  done\nend\n${functions}`;
}

function twins(body: (indent: string) => string): string {
  return storyOf(INDENTS.map(body));
}

describe("a compound operator that begins the line after its target is the target's (I-4035)", () => {
  test.for([
    ["+=", "9"],
    ["-=", "5"],
    ["*=", "14"],
    ["/=", "3.5"],
    ["\\=", "3"],
    ["%=", "1"],
    ["^=", "49"],
    ["..=", "72"],
  ] as const)("%s", ([operator, value], context) => {
    const source = storyOf(
      INDENTS.flatMap((at) => [
        `  local g = 7\n  g\n${at}${operator} 2\n  return g\n`,
        `  local t = { x = 7 }\n  t.x\n${at}${operator} 2\n  return t.x\n`,
      ]),
    );
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(`Values ${value}, ${value}, ${value}, ${value}.\n`);
  });

  test.for([
    ["after comments and a blank line", (at: string) => `  local g = 7\n  g -- target\n\n${at}-- operator\n${at}-= 2\n  return g\n`, "5"],
    ["with its value on a later line", (at: string) => `  local g = 7\n  g\n${at}+=\n${at}2\n${at}* 3\n  return g\n`, "13"],
    ["before another statement on its line", (at: string) => `  local g = 7\n  g\n${at}+= 2 g = g * 2\n  return g\n`, "18"],
    ["after an index", (at: string) => `  local t = { 7 }\n  t[1]\n${at}+= 2\n  return t[1]\n`, "9"],
    ["after a field that begins its own line", (at: string) => `  local t = { x = 7 }\n  t\n${at}.x\n${at}+= 2\n  return t.x\n`, "9"],
    ["on the line of a field that continues the target", (at: string) => `  local t = { x = 7 }\n  t\n${at}.x -= 2\n  return t.x\n`, "5"],
    ["inside a block", (at: string) => `  local g = 7\n  for i = 1, 2 do\n    if i then g\n${at}+= i end\n  end\n  return g\n`, "10"],
    ["with a function's result", (at: string) => `  local g = 7\n  g\n${at}+= (function() return 2 end)()\n  return g\n`, "9"],
  ] as const)("%s", ([_name, body, value], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(twins(body), context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(`Values ${value}, ${value}.\n`);
  });
});

describe("a binary operator that begins a line continues the value above it (I-4035)", () => {
  test.for([
    ["+", "9"],
    ["-", "5"],
    ["*", "14"],
    ["/", "3.5"],
    ["\\", "3"],
    ["%", "1"],
    ["^", "49"],
    ["..", "72"],
  ] as const)("%s", ([operator, value], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(twins((at) => `  local g = 7\n${at}${operator} 2\n  return g\n`), context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(`Values ${value}, ${value}.\n`);
  });
});

describe("a type annotation whose colon begins a line is the declaration's (I-4035)", () => {
  test.for([
    ["before a function", (at: string) => `  local g\n${at}: any = function() return 5 end\n  return g()\n`],
    ["before a function on a later line", (at: string) => `  local g\n${at}: any\n${at}= function() return 5 end\n  return g()\n`],
    ["with a type on a later line", (at: string) => `  local g\n${at}:\n${at}any = function() return 5 end\n  return g()\n`],
    ["after a comment", (at: string) => `  local g -- name\n${at}: any = function() return 5 end\n  return g()\n`],
    ["for each of two names", (at: string) => `  local a\n${at}: number, g\n${at}: any = 1, function() return 5 end\n  return g()\n`],
    ["of a constant", (at: string) => `  const g\n${at}: any = function() return 5 end\n  return g()\n`],
    ["with a table type over lines", (at: string) => `  local g\n${at}: {\n${at}x: number\n${at}} = { x = 5 }\n  return g.x\n`],
    ["without a value", (at: string) => `  local g\n${at}: number?\n  g = 5\n  return g\n`],
  ] as const)("%s", ([_name, body], context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(twins(body), context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe("Values 5, 5.\n");
  });
});

describe("a scene line that begins with an operator or a colon after a declaration is text (I-4035)", () => {
  test.for([
    ["+= 3 coins", "+= 3 coins"],
    ["-= 3 coins", "-= 3 coins"],
    ["*= 3 coins", "*= 3 coins"],
    [": any = function() return 5 end", "any = function() return 5 end"],
  ] as const)("%s", ([line, shown], context) => {
    const source = `scene start\n  & local g = 2\n${line}\n  After {g}.\n  done\nend\n`;
    const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(story.ContinueMaximally()).toBe(`${shown}\nAfter 2.\n`);
  });
});