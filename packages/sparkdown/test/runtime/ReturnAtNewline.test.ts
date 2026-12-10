import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function countingStory(context: RecordingContext, source: string) {
  const ctx = makeRuntimeStoryFromSource(`external tick()\n${source}`, context);
  expect(ctx.errorMessages).toEqual([]);
  let calls = 0;
  ctx.story.BindExternalFunction("tick", () => ++calls);
  return { story: ctx.story, calls: () => calls };
}

const choiceTexts = (story: { readonly currentChoices: readonly { text: string }[] }) =>
  story.currentChoices.map((choice) => choice.text);

describe("a continue returns at its newline", () => {
  test("a variable assigned between two lines holds its old value after the first continue", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `store x = 1\nscene start\n  First {x}.\n  & x = 2\n  Second {x}.\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("First 1.\n");
    expect(ctx.story.variablesState.$("x")).toBe(1);
    expect(ctx.story.Continue()).toBe("Second 2.\n");
    expect(ctx.story.variablesState.$("x")).toBe(2);
  });

  test("a table written between two lines is written once", (context) => {
    const { story, calls } = countingStory(context,
      `store t = { value = 0 }\nscene start\n  First.\n  & t.value = tick()\n  Second {t.value}.\nend\n`,
    );
    expect(story.Continue()).toBe("First.\n");
    expect(calls()).toBe(0);
    expect(story.Continue()).toBe("Second 1.\n");
    expect(calls()).toBe(1);
  });

  test("a host function called between two lines runs once, in the continue that reaches it", (context) => {
    const { story, calls } = countingStory(context, `scene start\n  First.\n  & tick()\n  Second.\nend\n`);
    expect(story.Continue()).toBe("First.\n");
    expect(calls()).toBe(0);
    expect(story.Continue()).toBe("Second.\n");
    expect(calls()).toBe(1);
  });

  test("a host function interpolated into consecutive lines is called once per line", (context) => {
    const { story, calls } = countingStory(context,
      `scene start\n  First {tick()}.\n  Second {tick()}.\nend\n`,
    );
    expect(story.Continue()).toBe("First 1.\n");
    expect(calls()).toBe(1);
    expect(story.Continue()).toBe("Second 2.\n");
    expect(calls()).toBe(2);
  });
});

describe("choices after a line", () => {
  test("a line before a choose block returns alone, and the next continue raises the choices with no text", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  Pick one.\n  choose\n    * One\n    * Two\n  end\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("Pick one.\n");
    expect(ctx.story.canContinue).toBe(true);
    expect(choiceTexts(ctx.story)).toEqual([]);
    expect(ctx.story.Continue()).toBe("");
    expect(ctx.story.canContinue).toBe(false);
    expect(choiceTexts(ctx.story)).toEqual(["One", "Two"]);
  });

  test("a caption inside the block returns with its choices from one continue", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  choose\n    Pick one.\n    * One\n    * Two\n  end\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("Pick one.");
    expect(ctx.story.canContinue).toBe(false);
    expect(choiceTexts(ctx.story)).toEqual(["One", "Two"]);
  });

  test("a line followed by `-> END` returns, and the next continue ends the story", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  Last.\n  -> END\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("Last.\n");
    expect(ctx.story.canContinue).toBe(true);
    expect(ctx.story.Continue()).toBe("");
    expect(ctx.story.canContinue).toBe(false);
    expect(choiceTexts(ctx.story)).toEqual([]);
    expect(ctx.story.currentErrors ?? []).toEqual([]);
  });

  test("a line followed by a fallback choice continues into the fallback's body", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  First.\n  choose\n    * ->\n  then\n    Second.\n  end\n  -> END\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("First.\n");
    expect(ctx.story.canContinue).toBe(true);
    expect(ctx.story.Continue()).toBe("Second.\n");
    expect(ctx.story.Continue()).toBe("");
    expect(ctx.story.canContinue).toBe(false);
    expect(ctx.story.currentErrors ?? []).toEqual([]);
  });
});
