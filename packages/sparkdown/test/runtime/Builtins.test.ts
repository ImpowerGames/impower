import { describe, expect, test } from "vitest";
import { enterStart } from "../../src/compiler/utils/planRoute";
import { START_FLOW_NAME } from "../../src/program/ProgramSymbols";
import { testVm } from "../engineUnderTest";
import {
  makeRuntimeStoryFromFile,
  makeRuntimeStoryFromSource,
  runToEnd,
  type CorpusStory,
} from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";
import { plainText } from "../../src/display/displayRuns";

const visitsOf = (story: CorpusStory, flow: string) =>
  story.perform({ op: "saveValues" }).values.find((value) => value.key === `visits:${flow}`)?.value;

const beatTexts = (vm: ReturnType<typeof testVm>["vm"]): string[] => {
  const out: string[] = [];
  for (let run = vm.run(); run.stop.kind === "beat"; run = vm.run()) {
    out.push(plainText(run.stop.beat.runs).trim());
  }
  return out;
};

describe("Builtins (ported from inkjs)", () => {
  test("count.turns() returns the current turn count", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "count-turns", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("0\n");
  });

  test("count.turns() reads 0 after a route enters the story at its start", () => {
    const ctx = internal.makeRuntimeStoryFromFile("builtins", "count-turns");
    const { vm } = testVm(ctx.root);
    expect(beatTexts(vm)).toEqual(["0"]);
    enterStart(vm, START_FLOW_NAME);
    expect(beatTexts(vm)).toEqual(["0"]);
  });

  test("count.turns() reads 0 after a reset to a new seed places a played story at its start", () => {
    const ctx = internal.makeRuntimeStoryFromFile("builtins", "count-turns");
    const { vm } = testVm(ctx.root);
    expect(beatTexts(vm)).toEqual(["0"]);
    expect(vm.reseed(7)).toEqual({ ok: false, failure: { kind: "touched" } });
    vm.reset(7);
    expect(beatTexts(vm)).toEqual(["0"]);
  });

  test("count.turns() reads 0 after an untouched story is reseeded in place", () => {
    const ctx = internal.makeRuntimeStoryFromFile("builtins", "count-turns");
    const { vm } = testVm(ctx.root);
    expect(vm.reseed(7)).toEqual({ ok: true });
    expect(beatTexts(vm)).toEqual(["0"]);
  });

  test("a constructed story whose start scene takes parameters runs from its beginning and saves", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      "scene start(x)\n  Hello {x} turn {count.turns()}.\n  done\nend\n", context,
    );
    expect(runToEnd(ctx.story)).toBe("Hello nil turn 0.\n");
    expect(() => ctx.story.state.toJson()).not.toThrow();
  });

  test("a start with arguments binds the start scene's parameters and begins a turn", () => {
    const ctx = internal.makeRuntimeStoryFromSource(
      "scene start(a)\n  Value {a} turn {count.turns()}.\n  done\nend\n",
    );
    const { vm } = testVm(ctx.root);
    expect(
      vm.start(
        { kind: "flow", name: START_FLOW_NAME, args: [42] },
        { seed: 7, values: [] },
      ).ok,
    ).toBe(true);
    expect(beatTexts(vm)).toEqual(["Value 42 turn 1."]);
  });

  test("math.floor and math.ceil", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "floor-ceiling-and-casts", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(runToEnd(ctx.story)).toBe("1\n2\n2\n1\n2\n1\n");
  });

  test("read count survives across tunnel callstack", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "read-count-across-callstack", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "1) Seen first 1 times.\nIn second.\n2) Seen first 1 times.\n",
    );
  });

  test("read count across threads", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "read-count-across-thread", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("0\nInside aside.\n1\n");
  });

  test("count.visited(-> t) — boolean has-the-reader-been-here shorthand", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "visited-shorthand", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "false\nInside aside.\ntrue\nSeen it.\nNever been there.\n",
    );
  });

  test("read count dot-separated path", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "read-count-dot-separated-path", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("hi\nhi\nhi\n3\n");
  });

  test("read count via variable divert target (`store x = -> knot; -> x(arg)`)", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "read-count-variable-target", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "Count start - 0 0 0\n1\n2\n3\nCount end - 3 3 3\n",
    );
  });

  test("turns since nested (choice depth-driven TURNS_SINCE)", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "turns-since-nested", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("-1 = -1\n");
    expect(ctx.story.currentChoices.length).toBe(1);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("stuff\n0 = 0\n");
    expect(ctx.story.currentChoices.length).toBe(1);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("more stuff\n1 = 1\n");
  });

  test("turns since with variable target", (context) => {
    const ctx = makeRuntimeStoryFromFile(
      "builtins",
      "turns-since-variable-target", context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("0\n0\n");
    expect(ctx.story.currentChoices.length).toBe(1);
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("1\n");
  });

  test("turns (choice loop)", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "turns-choice-loop", context);
    expect(ctx.errorMessages).toEqual([]);
    for (let i = 0; i < 10; i++) {
      expect(ctx.story.Continue()).toBe(`${i}\n`);
      expect(ctx.story.Continue()).toBe("");
      ctx.story.ChooseChoiceIndex(0);
    }
  });

  test("visit counts when choosing (VisitCountAtPathString)", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "visit-counts-when-choosing", context);
    expect(ctx.errorMessages).toEqual([]);

    expect(visitsOf(ctx.story, "TestKnot")).toBe(0);
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(0);

    ctx.story.ChoosePathString("TestKnot", true, []);
    expect(visitsOf(ctx.story, "TestKnot")).toBe(1);
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(0);

    ctx.story.Continue();
    expect(visitsOf(ctx.story, "TestKnot")).toBe(1);
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(0);

    ctx.story.Continue();
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(0);

    ctx.story.ChooseChoiceIndex(0);
    expect(visitsOf(ctx.story, "TestKnot")).toBe(1);
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(0);

    ctx.story.Continue();
    expect(visitsOf(ctx.story, "TestKnot")).toBe(1);
    expect(visitsOf(ctx.story, "TestKnot2")).toBe(1);
  });

  test("visit count bug due to nested containers", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "visit-count-bug-nested-containers", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("1\n");
    expect(ctx.story.Continue()).toBe("");
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("choice\n1\n");
  });
});

describe("Builtins — ported from ink fixture rewrites", () => {
  test("turns since (rewrite of inkjs `turns_since.ink`)", (context) => {
    const ctx = makeRuntimeStoryFromFile("builtins", "turns-since", context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("-1\n0\n");
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("1\n");
    ctx.story.ChooseChoiceIndex(0);
    expect(ctx.story.ContinueMaximally()).toBe("2\n");
  });
});
