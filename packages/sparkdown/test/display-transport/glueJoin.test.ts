import { describe, expect, test } from "vitest";
import { continueShowedSomething, cueText, shownRuns, type ContinuingStory } from "../runtime/runtimeTestHarness";
import { makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import type { DisplayRun } from "../../src/display/displayRuns";
import { testCompiler, testStory } from "../engineUnderTest";
import type { Simulator } from "../../src/runtime/Simulator";

interface Step {
  text: string;
  tables: { target: unknown; character: unknown; text: unknown }[];
}

function field(obj: { readonly value?: { get(key: string): unknown } | null }, key: string): unknown {
  return (obj.value?.get(key) as { value?: unknown } | undefined)?.value;
}

const SILENT_SIMULATOR: Simulator = {
  forceCondition: () => null,
  forceChoice: () => null,
  willForceCondition: () => false,
  willForceChoice: () => false,
  saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
};

function steps(context: RecordingContext, source: string): Step[] {
  const { story } = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  return stepsOf(story, errors);
}

function simulatedSteps(source: string, simulator: Simulator): Step[] {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  if (!result.program.chunks) {
    throw new Error("glue-join fixture failed to compile");
  }
  const story = testStory(result.program.chunks);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  story.simulator = simulator;
  return stepsOf(story, errors);
}

function stepsOf(story: ContinuingStory, errors: string[]): Step[] {
  const out: Step[] = [];
  while (story.canContinue) {
    const text = story.Continue() ?? "";
    if (!continueShowedSomething(story)) continue;
    out.push({
      text,
      tables: story.currentDisplayInstructions.map((t) => {
        const text = field(t, "text");
        return {
          target: field(t, "target"),
          character: cueText(field(t, "cue")),
          text: Array.isArray(text) ? shownRuns(text as DisplayRun[]) : text,
        };
      }),
    });
  }
  expect(errors).toEqual([]);
  return out;
}

function texts(context: RecordingContext, source: string): string[] {
  return steps(context, source).map((s) => s.text);
}

function inScene(body: string): string {
  return `scene start\n${body.replace(/^(?=.)/gm, "  ")}end\n`;
}

const TOUCHING = inScene(`Some..\n..content..\n..with glue.\ndone\n`);
const TRAILING = inScene(`Some ..\n.. content ..\n.. with glue.\ndone\n`);
const DIALOGUE = inScene(`HERO: Wait ..\n.. right there.\ndone\n`);

describe("glued display lines lower to display() calls", () => {
  test("a touching-glue chain is one step of three tables", (context) => {
    const [first] = steps(context, TOUCHING);
    expect(first!.tables).toEqual([
      { target: "action", character: undefined, text: "Some" },
      { target: undefined, character: undefined, text: "content" },
      { target: undefined, character: undefined, text: "with glue." },
    ]);
  });

  test("a trailing-glue chain is one step of three tables", (context) => {
    const [first] = steps(context, TRAILING);
    expect(first!.tables).toEqual([
      { target: "action", character: undefined, text: "Some " },
      { target: undefined, character: undefined, text: "content " },
      { target: undefined, character: undefined, text: "with glue." },
    ]);
  });

  test("glued dialogue keeps the cue on the first table only", (context) => {
    const [first] = steps(context, DIALOGUE);
    expect(first!.tables).toEqual([
      { target: "dialogue", character: "HERO", text: "Wait " },
      { target: undefined, character: undefined, text: "right there." },
    ]);
  });
});

describe("currentText of a joined chain", () => {
  test.for<[string, string, string[]]>([
    ["touching glue", TOUCHING, ["Somecontentwith glue.\n"]],
    ["trailing glue", TRAILING, ["Some content with glue.\n"]],
    ["glued dialogue", DIALOGUE, ["Wait right there.\n"]],
    [
      "continuation inside an if branch",
      inScene(`You see a ..\nif true then\n  .. red door.\nend\ndone\n`),
      ["You see a red door.\n"],
    ],
    [
      "three trailing-glue dialogue lines",
      inScene(`HERO: One ..\nHERO: .. two ..\nHERO: .. three.\ndone\n`),
      ["One two three.\n"],
    ],
    [
      "mid-body glue in a block dialogue",
      inScene(`HERO:\n  First ..\n  .. second.\ndone\n`),
      ["First second.\n"],
    ],
    [
      "a trailing break on its own",
      inScene(`First >\nLast.\ndone\n`),
      ["First\n", "Last.\n"],
    ],
    [
      "a trailing break the next line carries on after",
      inScene(`First .. >\n.. second.\nLast.\ndone\n`),
      ["First\n", "second.\n", "Last.\n"],
    ],
    [
      "a bare interpolation line as the continuation",
      `store count = 3\n${inScene(`You have ..\n.. {count}\ndone\n`)}`,
      ["You have 3\n"],
    ],
  ])("%s reads as the flat text did", ([_name, source, expected], context) => {
    expect(texts(context, source)).toEqual(expected);
  });
});

describe("step boundaries around glue", () => {
  test("the line after a glued pair starts its own step", (context) => {
    const result = steps(context, inScene(`You see a ..\n.. red door.\nIt is locked.\ndone\n`));
    expect(result.map((s) => s.text)).toEqual([
      "You see a red door.\n",
      "It is locked.\n",
    ]);
    expect(result[1]!.tables).toEqual([
      { target: "action", character: undefined, text: "It is locked." },
    ]);
  });

  test("a simulator with no verdict leaves an if to its own value", () => {
    const source = inScene(`You see a ..\nif true then\n  .. red door.\nend\nIt is locked.\n`);
    expect(simulatedSteps(source, SILENT_SIMULATOR).map((s) => s.text)).toEqual([
      "You see a red door.\n",
      "It is locked.\n",
    ]);
  });

  test("an empty continuation keeps the step open for the next line only", (context) => {
    const source = inScene(`You see ..\n.. {if true then "" else ""} ..\n.. The door.\nAfter.\n`);
    expect(texts(context, source)).toEqual(["You see The door.\n", "After.\n"]);
  });

  test("a tag on an empty continuation does not move the step boundary", (context) => {
    const source = inScene(`You see ..\nif true then\n  .. {if true then "" else ""} .. # marker\nend\n.. The door.\nAfter.\n`);
    const result = steps(context, source);
    expect(result.map((s) => s.text)).toEqual([
      "You see The door.\n",
      "After.\n",
    ]);
  });

  test("a whitespace-only continuation keeps the step open", (context) => {
    const source = `store x = ""\n${inScene(`First ..\n.. {x} ..\n.. Last ..\n.. word.\nAfter.\n`)}`;
    expect(texts(context, source)).toEqual(["First Last word.\n", "After.\n"]);
  });

  test("a table with empty text still ends its own step", (context) => {
    const result = steps(
      context,
      inScene(`& display({ target = "action", text = "" })\n& display({ target = "action", text = "" })\nAfter.\n`),
    );
    expect(result.map((s) => s.tables.length)).toEqual([1, 1, 1]);
  });
});
