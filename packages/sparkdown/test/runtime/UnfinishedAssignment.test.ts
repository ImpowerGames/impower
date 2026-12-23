import { describe, expect, test } from "vitest";
import type { TestStory } from "../engineUnderTest";
import { makeRuntimeStoryFromSource, type CorpusStory } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

const TAIL = "Well, then,\nStory follows.\n";

type SavingStory = CorpusStory | TestStory;

function runSavingEachStep(story: SavingStory): string {
  let out = "";
  while (story.canContinue) {
    out += story.Continue();
    story.state.toJson();
  }
  return out;
}

function inScene(body: string, top = ""): string {
  const lines = body.replace(/\n$/, "").split("\n");
  return `${top}scene start\n${lines.map((l) => `  ${l}`).join("\n")}\nend\n`;
}

function savedGlobals(story: SavingStory): Record<string, unknown> {
  return JSON.parse(story.state.toJson()).variablesState ?? {};
}

describe("an unfinished assignment", () => {
  test.for([
    ["`& x =`", inScene(`& x =\n${TAIL}`, `store x = 0\n`)],
    ["`& x +=`", inScene(`& x +=\n${TAIL}`, `store x = 0\n`)],
    ["`& x ..=`", inScene(`& x ..=\n${TAIL}`, `store x = "a"\n`)],
    ["`& x = )`", inScene(`& x = )\n${TAIL}`, `store x = 0\n`)],
  ] as const)(
    "%s reports one error, leaves the store as it was and saves",
    ([_name, src], context) => {
      const { story, errorMessages } = makeRuntimeStoryFromSource(src, context);
      expect(errorMessages).toHaveLength(1);
      const before = String(story.variablesState.$("x"));
      expect(runSavingEachStep(story)).toBe(TAIL);
      expect(String(story.variablesState.$("x"))).toBe(before);
    },
  );

  test("the statements after it still run and assign", (context) => {
    const src = inScene(`& x =\n& x = 5\nx is {x}.\n`, `store x = 0\n`);
    const { story, errorMessages } = makeRuntimeStoryFromSource(src, context);
    expect(errorMessages).toHaveLength(1);
    expect(runSavingEachStep(story)).toBe("x is 5.\n");
  });
});

describe("an unfinished `local`", () => {
  test("`& local y =` declares the local nil and saves", (context) => {
    const src = inScene(`& local y =\ny is {y == nil}.\n${TAIL}`);
    const { story, errorMessages } = makeRuntimeStoryFromSource(src, context);
    expect(errorMessages).toHaveLength(1);
    expect(runSavingEachStep(story)).toBe(`y is true.\n${TAIL}`);
  });

  test("a later assignment assigns the local, not a global", () => {
    const src = inScene(`& local y =\n& y = 2\ny is {y}.\n${TAIL}`);
    const { story, errorMessages } = internal.makeRuntimeStoryFromSource(src);
    expect(errorMessages).toHaveLength(1);
    expect(runSavingEachStep(story)).toBe(`y is 2.\n${TAIL}`);
    expect(Object.keys(savedGlobals(story))).not.toContain("y");
  });

  test("`& local p, q =` declares both locals nil and saves", () => {
    const src = inScene(
      `& local p, q =\n& q = 3\np is {p == nil}, q is {q}.\n${TAIL}`,
    );
    const { story, errorMessages } = internal.makeRuntimeStoryFromSource(src);
    expect(errorMessages).toHaveLength(1);
    expect(runSavingEachStep(story)).toBe(`p is true, q is 3.\n${TAIL}`);
    expect(Object.keys(savedGlobals(story))).not.toContain("q");
  });

  test("an unfinished local in a function leaves its caller's values alone", (context) => {
    const src = inScene(
      "Sum is {10 + f()}.\n",
      "function f()\n  local z =\n  return 1\nend\n",
    );
    const { story, errorMessages } = makeRuntimeStoryFromSource(src, context);
    expect(errorMessages).toHaveLength(1);
    expect(runSavingEachStep(story)).toBe("Sum is 11.\n");
  });
});
