import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function countingStory(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(
    `external tick()\n\nscene start\n${source.replace(/^(?=.)/gm, "  ")}end\n`, context,
  );
  expect(ctx.errorMessages).toEqual([]);
  let calls = 0;
  ctx.story.BindExternalFunction("tick", () => ++calls);
  const beats: [string, number][] = [];
  while (ctx.story.canContinue) {
    beats.push([ctx.story.Continue() ?? "", calls]);
  }
  return beats;
}

describe("each display line is evaluated once", () => {
  test("an action line's interpolated host call runs once when the next line is not glued", (context) => {
    expect(countingStory(context, "First {tick()}.\nSecond {tick()}.\n")).toEqual([
      ["First 1.\n", 1],
      ["Second 2.\n", 2],
      ["", 2],
    ]);
  });

  test("a dialogue line's interpolated host call runs once when the next line is not glued", (context) => {
    expect(
      countingStory(context, "ALICE: First {tick()}.\nBOB: Second {tick()}.\n"),
    ).toEqual([
      ["First 1.\n", 1],
      ["Second 2.\n", 2],
      ["", 2],
    ]);
  });

  test("a glued continuation still joins, and each part's host call runs once", (context) => {
    expect(
      countingStory(context, "First {tick()} ..\n.. second {tick()}.\nThird {tick()}.\n"),
    ).toEqual([
      ["First 1 second 2.\n", 2],
      ["Third 3.\n", 3],
      ["", 3],
    ]);
  });

  test("a continuation reached through an `if` still joins", (context) => {
    expect(
      countingStory(context,
        "First {tick()} ..\nif true then\n  .. second {tick()}.\nend\nThird {tick()}.\n",
      ),
    ).toEqual([
      ["First 1 second 2.\n", 2],
      ["Third 3.\n", 3],
      ["", 3],
    ]);
  });
});
