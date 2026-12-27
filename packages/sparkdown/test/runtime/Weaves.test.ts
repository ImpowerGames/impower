import { describe, expect, test } from "vitest";
import {
  collectDiagnostics,
  makeRuntimeStoryFromFile,
  playPicking,
  runToEnd,
} from "./runtimeRecordingHarness";

describe("Weaves (ported from inkjs)", () => {
  test("choose...then...end block (sparkdown new syntax)", (context) => {
    const ctx = makeRuntimeStoryFromFile("weaves", "choose-then-block", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(["Hi", "Hey"]);
    ctx.story.ChooseChoiceIndex(0);
    expect(runToEnd(ctx.story)).toBe("Hi\nShe nods.\n");
  });

  test("unbalanced weave indentation (* * * nesting)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "weaves",
      "unbalanced-weave-indentation", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(["First"]);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.Continue()).toBe("First\n");
    expect(ctx.story.Continue()).toBe("");
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual([
      "Very indented",
    ]);
    ctx.story.ChooseChoiceIndex(0);
    expect(runToEnd(ctx.story)).toBe("Very indented\nEnd\n");
  });

  test("weave gathers (nested * + - - gathers)", (context) => {
    const ctx = makeRuntimeStoryFromFile("weaves", "weave-gathers", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual([
      "one",
      "four",
    ]);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("one\n");
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(["two"]);
    ctx.story.ChooseChoiceIndex(0);
    expect(runToEnd(ctx.story)).toBe("two\nthree\nsix\n");
  });

  test("duplicate label anchor names emit a compile-time error", () => {
    const { errorMessages } = collectDiagnostics(
      `\nscene start\n  label x\n  one\n  label x\n  two\n`,
    );
    expect(errorMessages.some((m) => /same label name `x`/.test(m))).toBe(
      true,
    );
  });

  test("gather + choices + gather (rewrite of inkjs `conditional_choice_in_weave_2`)", (context) => {
    const ctx = makeRuntimeStoryFromFile("weaves", "conditional-choice-in-weave-2", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("first gather\n");
    expect(ctx.story.Continue()).toBe("");
    expect(ctx.story.currentChoices.length).toBe(2);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe(
      "the main gather\nbottom gather\n",
    );
  });

  test("conditional choice in weave (rewrite using an `if` around the choice)", (context) => {
    const ctx = makeRuntimeStoryFromFile("weaves", "conditional-choice-in-weave", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "start\ngather should be seen\n",
    );
    expect(ctx.story.currentChoices.length).toBe(1);
    expect(ctx.story.currentChoices[0]?.text).toBe("go to a stitch");

    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("result\n");
  });

  test("weave within sequence (rewrite of `{shuffle: -* choice nextline -> END}`)", (context) => {
    const ctx = makeRuntimeStoryFromFile("weaves", "weave-within-sequence", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.Continue();
    expect(ctx.story.currentChoices.length).toBe(1);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("choice\nnextline\n");
  });

  test("do blocks before a choose block's choices offer theirs in the same menu", (context) => {
    const menus = [["Inner", "Second 1", "Outer"]];
    const shown = [
      "Inner\nChose inner.\nAfter.\n",
      "Second 1\nChose second 1.\nAfter.\n",
      "Outer\nChose outer.\nAfter.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("weaves", "preamble-do-choices", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });

  test("a choose block in the body of a gated choice opens its own menu, and the body goes on after it", (context) => {
    const plays = [
      {
        picks: [0, 0],
        shown: ["", "Gated\n", "Inner\nChose inner.\nTook gated.\nAfter.\n"],
        menus: [["Gated", "Held", "Outer"], ["Inner"]],
      },
      {
        picks: [1, 0],
        shown: ["", "Held\n", "Nested\nThen nested.\nAfter.\n"],
        menus: [["Gated", "Held", "Outer"], ["Nested"]],
      },
      {
        picks: [2],
        shown: ["", "Outer\nChose outer.\nAfter.\n"],
        menus: [["Gated", "Held", "Outer"]],
      },
    ];
    for (const { picks, ...played } of plays) {
      const ctx = makeRuntimeStoryFromFile("weaves", "preamble-gated-choice-choose", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, picks)).toEqual(played);
    }
  });

  test("while and for loops before a choose block's choices offer one on each pass", (context) => {
    const menus = [["While 1", "While 2", "For 1", "For 2", "Outer"]];
    const shown = [
      "While 1\nChose while 1.\nAfter.\n",
      "While 2\nChose while 2.\nAfter.\n",
      "For 1\nAfter.\n",
      "For 2\nAfter.\n",
      "Outer\nAfter.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("weaves", "preamble-loop-choices", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });

  test("repeat and for-in loops before a choose block's choices offer one on each pass", (context) => {
    const menus = [["Repeat 1", "Repeat 2", "Each a", "Each b", "Outer"]];
    const shown = [
      "Repeat 1\nChose repeat 1.\nAfter.\n",
      "Repeat 2\nChose repeat 2.\nAfter.\n",
      "Each a\nAfter.\n",
      "Each b\nAfter.\n",
      "Outer\nAfter.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("weaves", "preamble-repeat-choices", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });

  test("each then clause of nested choose blocks runs once, after its own block and before the ones around it", (context) => {
    const menus = [["Inner", "Middle", "Outer"]];
    const shown = [
      "Inner\nTook inner.\nInner then.\nMiddle then.\nOuter then.\nAfter.\n",
      "Middle\nMiddle then.\nOuter then.\nAfter.\n",
      "Outer\nOuter then.\nAfter.\n",
    ];
    shown.forEach((text, pick) => {
      const ctx = makeRuntimeStoryFromFile("weaves", "preamble-then-clauses", context);
      expect(ctx.errorMessages).toEqual([]);
      expect(playPicking(ctx.story, [pick])).toEqual({ shown: ["", text], menus });
    });
  });
});
