import { describe, expect, test } from "vitest";
import { collectDiagnostics, makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

describe("Luau casts to type targets (#877)", () => {
  test.for(["return 55", "local b = 55\nreturn b", "if true then return 55 end"])
    ("preserves unindented statement after unfinished qualification: %s", (statement, context) => {
      const ctx = makeRuntimeStoryFromSource(`function f()\n  local a = 55 :: types.Number. --[[c]]\n${statement}\nend\nscene start\n  Value {f()}.\nend\n`, context);
      expect(ctx.errorMessages[0]).toEqual(coded("extra-type-qualifier"));
      expect(ctx.story.ContinueMaximally()).toBe("Value 55.\n");
    });
  test.for(["types --[[c]] .Number?", "types. --[[c]] Array<number>", "types --[====[long\ncomment]====] .Number?", "types. --[====[long\ncomment]====] Number?"])
    ("preserves following return after %s", (target, context) => {
      const ctx = makeRuntimeStoryFromSource(`function f()\n  local a = 55 :: ${target}\n  return a\nend\nscene start\n  Value {f()}.\nend\n`, context);
      expect(ctx.errorMessages).toEqual([]);
      expect(ctx.story.ContinueMaximally()).toBe("Value 55.\n");
    });
  test.for([["number | string", "<= 55"], ["(number | string)", "< 56"]])
    ("compares a cast to %s with %s", ([target, comparison], context) => {
      const ctx = makeRuntimeStoryFromSource(
        `function f()\n  local a = 55 :: ${target} ${comparison}\n  return a\nend\nscene start\n  Value {f()}.\nend\n`, context,
      );
      expect(ctx.errorMessages).toEqual([]);
      expect(ctx.story.ContinueMaximally()).toBe("Value true.\n");
    });
  test("reports an unclosed function target", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "function f()\n  local a = nil :: (number -> string\n  return 55\nend\nscene start\n  Value {f()}.\nend\n", context,
    );
    expect(ctx.errorMessages.some((message) => message.includes("Expected ')'"))).toBe(true);
  });
  test.each([
    ["(number", ")"],
    ["(x: number -> string", ")"],
    ["{number", "}"],
    ["Array<number", ">"],
    ["() -> (number", ")"],
    ["typeof(a", ")"],
    ["{[number: string}", "]"],
  ])("reports an unfinished target %s", (target, close) => {
    const ctx = collectDiagnostics(`function f()\n  local a = nil :: ${target}\n  return 55\nend\n`);
    expect(ctx.errorMessages.some((message) => message.includes(`Expected '${close}'`))).toBe(true);
  });
  test("preserves the value cast to an optional type", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "function f()\n  local a = 55 :: number?\n  return a\nend\nscene start\n  Value {f()}.\nend\n", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Value 55.\n");
  });
});
