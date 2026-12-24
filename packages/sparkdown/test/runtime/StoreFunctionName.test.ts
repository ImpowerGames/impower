import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromFiles, makeRuntimeStoryFromSource, runToEnd } from "./runtimeRecordingHarness";

const lines = (...rows: string[]) => `${rows.join("\n")}\n`;

const DOUBLE = lines("function double(x)", "  return x * 2", "end");

const TRIPLE = lines("function triple(x)", "  return x * 3", "end");

const START = lines("scene start", "  Value {f(2)}.", "end");

describe("a store declared with a top-level function's name", () => {
  test.for([
    ["the function above the store", `${DOUBLE}\nstore f = double\n\n${START}`],
    ["the function below the store", `store f = double\n\n${START}\n${DOUBLE}`],
    ["the store below the scene", `${DOUBLE}\n${START}\nstore f = double\n`],
    ["the name in parentheses", `${DOUBLE}\nstore f = (double)\n\n${START}`],
    ["a store of a type", `${DOUBLE}\nstore f: (number) -> number = double\n\n${START}`],
    ["a store of several names", `${DOUBLE}\nstore n, f = 1, double\n\n${START}`],
  ] as const)("holds the function: %s", ([_name, source], context) => {
    const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
    expect(errorMessages).toEqual([]);
    expect(warningMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 4.\n");
  });

  test("holds a function of another script", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromFiles(
      new Map([
        ["main.sd", `store f = double\n\n${START}`],
        ["library.sd", DOUBLE],
      ]),
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 4.\n");
  });

  test("keeps the function when a scene assigns the function's own name", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `${DOUBLE}\n${lines("scene start", "  & double = 5", "  Value {f(2)}.", "end")}\nstore f = double\n`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 4.\n");
  });

  test("takes another function by assignment, and a save keeps the one it holds", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `${DOUBLE}\n${TRIPLE}\nstore f = double\n\n${lines(
        "scene start",
        "  First {f(2)}.",
        "  Second {f(5)}.",
        "  & f = triple",
        "  Third {f(2)}.",
        "  Fourth {f(5)}.",
        "end",
      )}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    expect(story.Continue()).toBe("First 4.\n");
    const declared = story.state.ToJson();
    expect(story.Continue()).toBe("Second 10.\n");
    expect(story.Continue()).toBe("Third 6.\n");
    const assigned = story.state.ToJson();
    expect(story.Continue()).toBe("Fourth 15.\n");

    story.state.LoadJson(declared);
    expect(story.Continue()).toBe("Second 10.\n");
    story.state.LoadJson(assigned);
    expect(story.Continue()).toBe("Fourth 15.\n");
  });
});
