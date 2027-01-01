import { describe, expect, test } from "vitest";
import { continueShowedSomething, cueText, shownParts } from "../runtime/runtimeTestHarness";
import { makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import type { StoryPart } from "../../src/display/storyParts";
import { testCompiler, testStory } from "../engineUnderTest";
import { ControlCommand } from "../../src/ts-vm/ControlCommand";
import { ObjectValue, StringValue } from "../../src/ts-vm/Value";
import { PartsValue } from "../../src/ts-vm/PartsValue";

interface Step {
  text: string;
  tags: string[];
  flatText: string;
  tables: Record<string, unknown>[];
}

function compile(source: string) {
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
    throw new Error("display-call producer fixture failed to compile");
  }
  return testStory(result.program.chunks);
}

function steps(source: string): Step[] {
  const story = compile(source);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  const out: Step[] = [];
  for (let guard = 0; guard < 50; guard++) {
    if (story.canContinue) {
      story.Continue();
      if (!continueShowedSomething(story)) continue;
      const text = shownParts(story.currentParts);
      const tags = story.currentTags ?? [];
      let flatText = "";
      let inTag = false;
      for (const obj of story.state.outputStream) {
        if (obj instanceof ControlCommand) {
          if (obj.commandType === ControlCommand.CommandType.BeginTag) {
            inTag = true;
          } else if (obj.commandType === ControlCommand.CommandType.EndTag) {
            inTag = false;
          }
        } else if (!inTag && obj instanceof StringValue) {
          flatText += obj.value;
        }
      }
      out.push({
        text,
        tags: [...tags],
        flatText: flatText.trim(),
        tables: story.currentDisplayInstructions.map((t: ObjectValue) =>
          Object.fromEntries(
            [...(t.value?.entries() ?? [])].map(([k, v]) =>
              k === "cue"
                ? ["character", cueText((v as { value?: unknown }).value)]
                : [
                    k,
                    v instanceof ObjectValue
                      ? [...(v.value?.values() ?? [])].map(
                          (e) => (e as { value?: unknown }).value,
                        )
                      : v instanceof PartsValue
                        ? shownParts(v.parts)
                        : (v as { value?: unknown }).value,
                  ],
            ),
          ),
        ),
      });
    } else if (story.currentChoices.length > 0) {
      story.ChooseChoiceIndex(0);
    } else {
      break;
    }
  }
  expect(errors).toEqual([]);
  return out;
}

function recordedSteps(context: RecordingContext, source: string): Omit<Step, "flatText">[] {
  const { story } = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  const out: Omit<Step, "flatText">[] = [];
  for (let guard = 0; guard < 50; guard++) {
    if (story.canContinue) {
      const text = story.Continue() ?? "";
      if (!continueShowedSomething(story)) continue;
      out.push({
        text,
        tags: [...story.currentTags],
        tables: story.currentDisplayInstructions.map((t) =>
          Object.fromEntries(
            [...t.value.entries()].map(([k, { value: v }]) =>
              k === "cue"
                ? ["character", cueText(v)]
                : [
                    k,
                    Array.isArray(v)
                      ? shownParts(v as StoryPart[])
                      : v !== null && typeof v === "object"
                        ? Object.values(v)
                        : v,
                  ],
            ),
          ),
        ),
      });
    } else if (story.currentChoices.length > 0) {
      story.ChooseChoiceIndex(0);
    } else {
      break;
    }
  }
  expect(errors).toEqual([]);
  return out;
}

function displayCallSteps(
  source: string,
  expected: [text: string, tags: string[]][],
): Step[] {
  const run = steps(source);
  for (const step of run) {
    expect(step.flatText).toBe("");
  }
  expect(run.map((s) => [s.text, s.tags])).toEqual(expected);
  return run;
}

describe("display statements", () => {
  test("a line with a # tag carries the tag in its table", () => {
    const [step] = displayCallSteps(`scene start\n  The bell rings. # ominous\n  done\nend\n`, [
      ["The bell rings.\n", ["ominous"]],
    ]);
    expect(step!.tags).toEqual(["ominous"]);
    expect(step!.tables).toEqual([
      { target: "action", text: "The bell rings.", tags: ["ominous"] },
    ]);
  });

  test("a dialogue line with two tags", () => {
    const [step] = displayCallSteps(`scene start\n  HERO: Goodbye. # final # quiet\n  done\nend\n`, [
      ["Goodbye.\n", ["final", "quiet"]],
    ]);
    expect(step!.tags).toEqual(["final", "quiet"]);
    expect(step!.tables).toEqual([
      {
        target: "dialogue",
        character: "HERO",
        text: "Goodbye.",
        tags: ["final", "quiet"],
      },
    ]);
  });

  test("a tag is evaluated after the line's text", () => {
    const [step] = displayCallSteps(
      `store x = 0\nscene start\n  Say {bump()} # {x}\n  done\nend\n\nfunction bump()\nx += 1\nreturn "Hello"\nend\n`,
      [["Say Hello\n", ["1"]]],
    );
    expect(step!.tags).toEqual(["1"]);
  });

  test("a write with no layer names no target", () => {
    const [step] = displayCallSteps(`scene start\n  @: Layerless line.\n  done\nend\n`, [
      ["Layerless line.\n", []],
    ]);
    expect(step!.tables).toEqual([{ text: "Layerless line." }]);
  });

  test("an empty body keeps its own step with empty text", () => {
    const [empty, next] = displayCallSteps(`scene start\n  $:\n  Next.\n  done\nend\n`, [
      ["\n", []],
      ["Next.\n", []],
    ]);
    expect(empty!.tables).toEqual([{ target: "heading", text: "" }]);
    expect(next!.tables).toEqual([{ target: "action", text: "Next." }]);
  });

  test("a load line is a table with a load field", () => {
    const [load, next] = steps(`scene start\n  load overworld\n  The world appears.\n  done\nend\n`);
    expect(load!.flatText).toBe("");
    expect(load!.tables).toEqual([{ load: "overworld" }]);
    expect(next!.tables).toEqual([
      { target: "action", text: "The world appears." },
    ]);
  });

  test("a load line's names may interpolate", (context) => {
    const [load] = recordedSteps(context, `store w = "overworld"\nscene start\n  load {w} underworld\n  done\nend\n`);
    expect(load!.tables).toEqual([{ load: "overworld underworld" }]);
  });

  test("a mid-line divert joins the target's first line", () => {
    const [step] = displayCallSteps(
      `scene start\n  We hurried home to -> b\nend\n\nscene b\n  Savile Row.\n  done\nend\n`,
      [["We hurried home to Savile Row.\n", []]],
    );
    expect(step!.text).toBe("We hurried home to Savile Row.\n");
    expect(step!.tables).toEqual([
      { target: "action", text: "We hurried home to ", open: true },
      { target: "action", text: "Savile Row." },
    ]);
  });

  test("a mid-line load divert keeps its load step", () => {
    const run = displayCallSteps(
      `scene start\n  We hurried home to -> load b\nend\n\nscene b\n  Savile Row.\n  done\nend\n`,
      [
        ["We hurried home to\n", []],
        ["[[load b]]\n", []],
        ["Savile Row.\n", []],
      ],
    );
    expect(run.map((s) => s.tables)).toEqual([
      [{ target: "action", text: "We hurried home to " }],
      [{ text: "[[load b]]" }],
      [{ target: "action", text: "Savile Row." }],
    ]);
  });
});

describe("producers outside display statements", () => {
  test("a standalone asset line", () => {
    const [step] = displayCallSteps(
      `scene start\n  [[show backdrop BG]] ((play music M))\n  Next.\n  done\nend\n`,
      [
        ["[[show backdrop BG]]((play music M))\n", []],
        ["Next.\n", []],
      ],
    );
    expect(step!.tables).toEqual([
      { text: "[[show backdrop BG]]((play music M))" },
    ]);
  });

  test("a load arrow's directive is its own step", () => {
    const [load, next] = displayCallSteps(
      `scene start\n  -> load b\nend\n\nscene b\n  Here.\n  done\nend\n`,
      [
        ["[[load b]]\n", []],
        ["Here.\n", []],
      ],
    );
    expect(load!.tables).toEqual([{ text: "[[load b]]" }]);
    expect(next!.tables).toEqual([{ target: "action", text: "Here." }]);
  });

  test("an arm of a queue, with its tag", () => {
    const [step] = displayCallSteps(`scene start\n  queue\n    | A # t\n    | B\n  end\n  done\nend\n`, [
      ["A\n", ["t"]],
    ]);
    expect(step!.tags).toEqual(["t"]);
    expect(step!.tables).toEqual([{ target: "action", text: "A", tags: ["t"] }]);
  });

  test("a bare {expr} line", () => {
    const [step] = displayCallSteps(`scene start\n  {1 + 2}\n  done\nend\n`, [["3\n", []]]);
    expect(step!.tables).toEqual([{ target: "action", text: "3" }]);
  });

  test("a {x}{y} chain is one call", () => {
    const [step] = displayCallSteps(
      `store x = 5\nstore y = 4\nscene start\n  {x}{y}\n  done\nend\n`,
      [["54\n", []]],
    );
    expect(step!.tables).toEqual([{ target: "action", text: "54" }]);
  });

  test("display(text) pushes a table on the default target", () => {
    const run = displayCallSteps(
      `scene start\n  & f()\n  Next.\n  done\nend\n\nfunction f()\ndisplay("hi")\ndisplay("two")\nend\n`,
      [
        ["hi\n", []],
        ["two\n", []],
        ["Next.\n", []],
      ],
    );
    expect(run[0]!.tables).toEqual([{ text: "hi" }]);
  });

  test("display(text) inside an interpolation lands in the enclosing line's text", () => {
    const [step] = steps(
      `scene start\n  Say {f()} now.\n  done\nend\n\nfunction f()\ndisplay("hi")\nreturn "!"\nend\n`,
    );
    expect(step!.flatText).toBe("");
    expect(step!.tables).toEqual([{ target: "action", text: "Say hi! now." }]);
  });

  test("a picked choice echoes its text", () => {
    const run = displayCallSteps(
      `scene start\n  choose\n    * Take it\n      Taken.\n  end\n  done\nend\n`,
      [
        ["", []],
        ["Take it\n", []],
        ["Taken.\n", []],
      ],
    );
    expect(run.map((s) => s.tables)).toEqual([
      [],
      [{ text: "Take it" }],
      [{ target: "action", text: "Taken." }],
    ]);
  });

  test("a picked choice with bracketed text echoes the start and inner text", () => {
    const run = displayCallSteps(
      `scene start\n  choose\n    * Take[ it] now\n      Taken.\n  end\n  done\nend\n`,
      [
        ["", []],
        ["Take now\n", []],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.tables).toEqual([{ text: "Take now" }]);
  });

  test("a picked choice with a tag carries it in the echo's table", () => {
    const run = displayCallSteps(
      `scene start\n  choose\n    * Take it # picked\n      Taken.\n  end\n  done\nend\n`,
      [
        ["", []],
        ["Take it\n", ["picked"]],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.tags).toEqual(["picked"]);
    expect(run[1]!.tables).toHaveLength(1);
    expect(run[1]!.tables[0]!["tags"]).toEqual(["picked"]);
  });

  test("a bracketed picked choice with a tag after the brackets", () => {
    const run = displayCallSteps(
      `scene start\n  choose\n    * Take[ it] now # picked\n      Taken.\n  end\n  done\nend\n`,
      [
        ["", []],
        ["Take now\n", ["picked"]],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.tags).toEqual(["picked"]);
    expect(run[1]!.tables).toHaveLength(1);
    expect(run[1]!.tables[0]!["tags"]).toEqual(["picked"]);
  });

  test("a tag in a choice's start content is evaluated before its chosen-only text", () => {
    const run = displayCallSteps(
      `store x = 0\nscene start\n  choose\n    * Take # {{bump}}[ label] {x}\n      Taken.\n  end\n  done\nend\n\nfunction bump()\nx += 1\nreturn x\nend\n`,
      [
        ["", []],
        ["Take 1\n", ["1"]],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.text).toBe("Take 1\n");
    expect(run[1]!.tables).toHaveLength(1);
  });

  test("tags between a choice's words keep their evaluation order", () => {
    const run = displayCallSteps(
      `store x = 0\nscene start\n  choose\n    * {bump()} # {x}[ label] {bump()} # {x}\n      Taken.\n  end\n  done\nend\n\nfunction bump()\nx += 1\nreturn x\nend\n`,
      [
        ["", []],
        ["1 2\n", ["1", "2"]],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.tags).toEqual(["1", "2"]);
  });

  test("a string constant holding private use characters compiles, and its value shows them as text", (context) => {
    const [step] = recordedSteps(
      context,
      `store v = "\\u{E010}${"\\u{E03F}".repeat(7)}"\nscene start\n  A {v} Z\n  done\nend\n`,
    );
    expect(step!.text.replace(/\s+/g, " ").trim()).toBe(`A \u{E010}${"\u{E03F}".repeat(7)} Z`);
  });

  test("a value in a line's tag or a choice's tag reaches the host's tags as written, private use characters included", () => {
    const values = `store v = "*a\\u{E002}b\\u{E010}\\u{E021}c"\n`;
    const written = "*a\u{E002}b\u{E010}\u{E021}c";
    const [line] = displayCallSteps(`${values}scene start\n  Said. # {v}\n  done\nend\n`, [
      ["Said.\n", [written]],
    ]);
    expect(line!.tables[0]!["tags"]).toEqual([written]);
    const run = displayCallSteps(
      `${values}scene start\n  choose\n    * Take # {v}\n      Taken.\n  end\n  done\nend\n`,
      [
        ["", []],
        ["Take\n", [written]],
        ["Taken.\n", []],
      ],
    );
    expect(run[1]!.tables[0]!["tags"]).toEqual([written]);
  });

  test("a picked choice ending in an inline divert joins the target's line", () => {
    const run = displayCallSteps(
      `scene start\n  choose\n    * Take it -> b\n  end\nend\n\nscene b\n  now.\n  done\nend\n`,
      [
        ["", []],
        ["Take it now.\n", []],
      ],
    );
    expect(run[1]!.text).toBe("Take it now.\n");
    expect(run[1]!.tables).toEqual([
      { text: "Take it ", open: true },
      { target: "action", text: "now." },
    ]);
  });
});
