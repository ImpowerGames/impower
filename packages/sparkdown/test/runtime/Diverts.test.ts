import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  collectDiagnostics,
  makeRuntimeStoryFromFile,
  makeRuntimeStoryFromSource,
  runToEnd,
} from "./runtimeRecordingHarness";
import { coded } from "../reportText";

describe("Diverts (ported from inkjs)", () => {
  test("same-line divert is inline", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "same-line-divert-is-inline", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe(
      "We hurried home to Savile Row as fast as we could.\n",
    );
  });

  test("DONE stops flow", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "done-stops-flow", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("");
  });

  test("divert not found surfaces as a compile-time error", () => {
    const { errorMessages } = collectDiagnostics(
      `\nscene start\n  -> nowhere\n`,
    );
    expect(errorMessages.some((m) => m.includes("not found"))).toBe(true);
  });

  test("empty divert outside a choice emits a warning", () => {
    const { warningMessages } = collectDiagnostics(
      `\nscene start\n  text\n  ->\n  more\n`,
    );
    expect(warningMessages.includes(coded("empty-divert"))).toBe(true);
  });

  test("basic tunnel (`-> f ->` call + `->->` return)", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "basic-tunnel", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("Hello world\n");
  });

  test("complex tunnels (chained parameterized tunnel calls)", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "complex-tunnels", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "one (1)\none and a half (1.5)\ntwo (2)\nthree (3)\n",
    );
  });

  test("path to self (tunnel + divert loops back to same label)", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "path-to-self", context);
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.ContinueMaximally();
    ctx.story.ChooseChoiceIndex(0);
    ctx.story.ContinueMaximally();
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.canContinue).toBe(true);
  });

  test("tunnel onwards after tunnel (`-> X ->->` chained pop)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "tunnel-onwards-after-tunnel", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "Hello...\n...world.\nThe End.\n",
    );
  });
  test("tunnel onwards divert after with arg (`->-> b(5 + 3)`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "tunnel-onwards-divert-after-with-arg", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("8\n");
  });

  test("tunnel onwards divert override (`->-> B` jumps to B, not caller)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "tunnel-onwards-divert-override", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("This is A\nNow in B.\n");
  });
  test("tunnel onwards with param default choice (`* ->-> elsewhere(8)`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "tunnel-onwards-with-param-default-choice", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("8\n");
  });

  test("tunnel vs thread behaviour", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "tunnel-vs-thread", context);
    expect(ctx.errorMessages).toEqual([]);
    let output = "";
    while (ctx.story.canContinue) output += ctx.story.Continue();
    expect(output).toBe(
      "Start.\nIn tunnel.\nAfter tunnel.\nIn thread.\nAfter thread.\n",
    );
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(['"End"']);
  });

  test("compare divert targets with `==` (`-> place` as a first-class value)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "compare-divert-targets", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "different knot\nsame knot\nsame knot\ndifferent knot\nsame knot\nsame knot\n",
    );
  });

  test("divert targets with parameters (`-> place(5)`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "divert-targets-with-parameters", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("5\n");
  });

  test("a dotted target takes its arguments as a relative one does (#1642)", (context) => {
    const shown =
      "Inner 1.\nVisit 2 t.\nAside 3.\nSecond 4 b.\nLeave 4.\nLast 5.\n";
    const dotted = makeRuntimeStoryFromFile(
      "diverts",
      "dotted-divert-targets-with-arguments", context,
    );
    const relative = makeRuntimeStoryFromSource(
      readFileSync(
        join(__dirname, "fixtures", "diverts", "dotted-divert-targets-with-arguments.sd"),
        "utf8",
      ).replace(/(->->|->|<-) outer\.(?!inner\b)/g, "$1 "), context,
    );
    const play = (ctx: typeof dotted) => ({
      shown: ctx.story.ContinueMaximally(),
      errors: ctx.errorMessages,
      warnings: ctx.warningMessages,
    });
    const expected = { shown, errors: [], warnings: [] };
    expect(play(relative)).toEqual(expected);
    expect(play(dotted)).toEqual(expected);
  });

});

describe("Diverts — multi-target tunnels", () => {
  test("`-> A -> B -> C` (last target is plain divert)", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "multi-target-tunnel", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "In first.\nIn second.\nIn third.\n",
    );
  });

  test("`-> A -> B -> C ->` (trailing arrow makes last target a tunnel too)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "multi-target-tunnel-chain", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "In first.\nIn second.\nIn third.\nBack at start.\n",
    );
  });
});

describe("Diverts — ported from ink fixture rewrites", () => {
  test("divert in conditional (rewrite of inkjs `divert_in_conditional.ink`)", (context) => {
    const ctx = makeRuntimeStoryFromFile("diverts", "divert-in-conditional", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("");
  });

  test("tunnel-onwards to a divert-target stored in a function parameter", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "tunnel-onwards-variable-target", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toMatch(
      "This is outer\nThis is the_esc\n",
    );
  });

  test("divert to weave points (cross-stitch label lookup + alternator-arm divert)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "diverts",
      "divert-to-weave-points", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "gather\ntest\nchoice content\ngather\nsecond time round\n",
    );
  });
});
