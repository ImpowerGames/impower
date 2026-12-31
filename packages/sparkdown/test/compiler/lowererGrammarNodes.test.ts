import { describe, expect, test } from "vitest";
import { compileSource } from "./compileSnapshot";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";

const inStart = (body: string) =>
  `scene start\n${body
    .split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n")}\nend\n`;

describe("lowerer grammar distinctions", () => {
  test("run paths distinguish quoted and unquoted content", () => {
    expect(stripAnsi(dumpTree('run "scripts/start.sdm"\n'))).toContain("RunQuotedPath");
    expect(stripAnsi(dumpTree("run scripts/start\n"))).toContain("RunUnquotedPath");
    for (const [source, quote] of [['run "scripts/start.sdm"\n', '"'], ["run 'scripts/start'\n", "'"]]) {
      expect(compileSource(source!).find((e) => e.block?.run)?.block?.run).toMatchObject({
        path: "scripts/start",
        quote,
      });
    }
    expect(compileSource("run start.sdm\n").find((e) => e.block?.run)?.block?.run).toMatchObject({
      path: "start",
      written: "start.sdm",
      quote: "",
    });
    const unquotedPath = compileSource("run scripts/start\n");
    expect(unquotedPath.find((e) => e.block?.run)).toBeUndefined();
    expect(unquotedPath.flatMap((e) => e.block?.diagnostics ?? []).map((d) => wordedText(d))).toEqual([
      'Quote a path: run "scripts/start"',
    ]);
  });

  test("unquoted props distinguish whole numeric, boolean and word values", () => {
    const source = 'replace layout main {\n  text #gap=-1.5 #enabled=true #hidden=false #width=16px #label=trueish\n}\n';
    const tree = stripAnsi(dumpTree(source));
    expect(tree).toContain("InlinePropNumericValue");
    expect(tree).toContain("InlinePropBooleanValue");
    expect(tree).toContain("InlinePropWordValue");
    const layouts = compileSource(source).find((e) => e.block?.sparkle?.layouts)?.block?.sparkle?.layouts;
    expect((layouts as any)?.main.children[0].props).toEqual({
      gap: { kind: "literal", value: -1.5 },
      enabled: { kind: "literal", value: true },
      hidden: { kind: "literal", value: false },
      width: { kind: "literal", value: "16px" },
      label: { kind: "literal", value: "trueish" },
    });
  });

  test.each([
    'run "scripts/start.sdm" ',
    "run 'scripts/start.sdm'\t",
    'run "scripts/start.sdm"  # tag',
  ])("%s retains its quoted path with trailing whitespace", (line) => {
    expect(compileSource(`${line}\n`).find((e) => e.block?.run)?.block?.run?.path).toBe("scripts/start");
  });

  test.for([
    "Before > .. load forest",
    "Before .. > .. load forest",
    ":\n  .. load forest",
    "Before > ..\tload forest",
    ":\n  ..\tload forest",
  ])("%s keeps a load directive after spaced glue", (line, context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(inStart(`${line}\ndone`), context);
    expect(errorMessages).toEqual([]);
    const warnings: string[] = [];
    story.onError = (message) => warnings.push(message);
    const loads: string[] = [];
    const texts: string[] = [];
    for (let i = 0; story.canContinue && i < 10; i++) {
      const text = story.Continue();
      if (text != null) texts.push(text);
      for (const instruction of story.currentDisplayInstructions) {
        const value = (instruction.value?.get("load") as any)?.value;
        if (value != null) loads.push(value);
      }
    }
    expect(loads).toEqual(["forest"]);
    expect(texts.join("")).not.toContain("load forest");
    expect(warnings).toEqual([]);
  });

  test("display load keyword is visible in the tree", () => {
    expect(stripAnsi(dumpTree("load forest\n"))).toContain("DisplayLoadKeyword");
    expect(stripAnsi(dumpTree("HERO: load forest\n"))).not.toContain("DisplayLoadKeyword");
  });

  test("break glue and named event handlers already have nodes", () => {
    expect(stripAnsi(dumpTree("A .. > .. B\n"))).toContain("LeadingGlue");
    expect(stripAnsi(dumpTree("replace layout main {\n  button @click=go\n}\n"))).toContain("LuauSparkleEventHandlerName");
  });

  test.for([
    "load forest",
    ": load forest",
    ".. load forest",
    ":\n  load forest",
    ":\n\n  load forest",
    ":\n  \n\n  load forest",
    ":\n  // preload the next scene\n  load forest",
  ])(
    "%s remains a load directive", (line, context) => {
      const { story, errorMessages } = makeRuntimeStoryFromSource(inStart(`${line}\ndone`), context);
      expect(errorMessages).toEqual([]);
      story.Continue();
      const fields = story.currentDisplayInstructions[0]?.value;
      expect((fields?.get("load") as any)?.value).toBe("forest");
      expect(fields?.has("text")).toBe(false);
    },
  );

  test("a load after a break is a directive, but dialogue and mid-line words stay text", (context) => {
    const { story } = makeRuntimeStoryFromSource(
      inStart("Before > load forest\nHERO: load forest\nWe load forest\ndone"),
      context,
    );
    story.Continue();
    story.Continue();
    expect((story.currentDisplayInstructions[0]?.value?.get("load") as any)?.value).toBe("forest");
    expect(story.Continue()).toBe("load forest\n");
    expect(story.Continue()).toBe("We load forest\n");
  });

  test("tags substitute only lone variables", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `store amount = 8\n${inStart("Text # {amount} { amount } {amount + 1} {amount.value} {amount[1]} {fn()}\ndone")}`,
      context,
    );
    expect(errorMessages).toEqual([]);
    story.Continue();
    expect(story.currentTags).toEqual(["8 8 {amount + 1} {amount.value} {amount[1]} {fn()}"]);
  });

  test("a load word without arguments remains literal text", (context) => {
    const { story } = makeRuntimeStoryFromSource(inStart("load \ndone"), context);
    expect(story.Continue()).toBe("load\n");
    expect(story.currentDisplayInstructions[0]?.value?.has("load")).toBe(false);
  });

  test("named handlers retain reference semantics", () => {
    const source = "replace layout main {\n  button @click=go\n}\n";
    const layouts = compileSource(source).find((e) => e.block?.sparkle?.layouts)?.block?.sparkle?.layouts;
    expect((layouts as any)?.main.children[0].events).toEqual([
      { event: "click", handler: { kind: "ref", name: "go" } },
    ]);
  });
});
