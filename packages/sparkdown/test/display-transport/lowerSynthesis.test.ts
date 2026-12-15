import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "../runtime/runtimeRecordingHarness";
import { styleSegments } from "./styleSegments";
import type { DisplayTable } from "../corpus/CorpusStory";
import { writtenParts, type StoryPart } from "../../src/display/storyParts";
import { plainTableValue, shownParts } from "../runtime/runtimeTestHarness";

function run(context: RecordingContext, source: string) {
  const { story } = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  story.Continue();
  return { story, errors };
}

function field(obj: { readonly value?: { get(key: string): unknown } | null }, key: string): unknown {
  return (obj.value?.get(key) as { value?: unknown } | undefined)?.value;
}

const cueOf = (obj: DisplayTable): unknown => plainTableValue(field(obj, "cue"));

describe("lowerer synthesis: display() from authored prose", () => {
  test("a plain action line lowers to a display() call", (context) => {
    const { story, errors } = run(context, `scene start\n  The room is quiet.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("action");
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "The room is quiet." }]);
    expect((story.currentText ?? "").trim()).toBe("The room is quiet.");
  });

  test("interpolation rides the table as a live-value string", (context) => {
    const { story, errors } = run(
      context,
      `store score = 5\nscene start\n  You have {score} gold.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("action");
    expect(styleSegments(field(instructions[0]!, "text") as StoryPart[])).toEqual([
      { text: "You have " },
      { text: "5", value: true },
      { text: " gold." },
    ]);
    expect((story.currentText ?? "").trim()).toBe("You have 5 gold.");
  });

  test("a dialogue line carries target=dialogue + the character cue", (context) => {
    const { story, errors } = run(context, `scene start\n  HERO: Hello there.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("dialogue");
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "Hello there." }]);
  });

  test("a line-end `>` split emits one display() call per beat", (context) => {
    const { story, errors } = run(
      context,
      `scene start\n  HERO:\n    First part. >\n    Second part.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    let instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "First part." }]);
    expect(story.canContinue).toBe(true);
    story.Continue();
    instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "Second part." }]);
  });

  test("an inline conditional rides the table (evaluated at call time)", (context) => {
    const { story, errors } = run(
      context,
      `scene start\n  You feel {if 2 > 1 then "great" else "bad"} today.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(styleSegments(field(instructions[0]!, "text") as StoryPart[])).toEqual([
      { text: "You feel " },
      { text: "great", value: true },
      { text: " today." },
    ]);
  });

  test("an inline [[asset]] directive rides as text in the table", (context) => {
    const { story, errors } = run(
      context,
      `define BG as image with\n  src = "x"\nend\nscene start\n  The sun rises. [[show backdrop BG]]\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(shownParts(field(instructions[0]!, "text") as StoryPart[])).toBe(
      "The sun rises. [[show backdrop BG]]",
    );
    expect((field(instructions[0]!, "text") as StoryPart[]).at(-1)).toEqual({
      kind: "directive",
      directive: { kind: "image", control: "show", target: "backdrop", assets: ["BG"], clauses: {} },
    });
  });

  test("a trailing # tag rides the call's table", (context) => {
    const { story, errors } = run(context, `scene start\n  The bell rings. # ominous\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "The bell rings." }]);
    expect(story.currentTags).toEqual(["ominous"]);
  });

  const segmentsOf = (context: RecordingContext, line: string, prefix = "") => {
    const { story, errors } = run(context, `${prefix}scene start\n  ${line}\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    return {
      segments: styleSegments(field(instructions[0]!, "text") as StoryPart[]),
      text: writtenParts(story.currentParts).trim(),
    };
  };

  test("a styled span rides the table as a run with its marks, and the text writes it as its tag", (context) => {
    expect(segmentsOf(context, "This is **bold** here.")).toEqual({
      segments: [
        { text: "This is " },
        { text: "bold", marks: ["**"] },
        { text: " here." },
      ],
      text: "This is <b=2>bold</b> here.",
    });
  });

  test("nested spans and mark lengths ride as the grammar reads them", (context) => {
    expect(segmentsOf(context, "A **a /b/ c** ~~~d~~~ __e__").segments).toEqual([
      { text: "A " },
      { text: "a ", marks: ["**"] },
      { text: "b", marks: ["**", "/"] },
      { text: " c", marks: ["**"] },
      { text: " " },
      { text: "d", marks: ["~~~"] },
      { text: " " },
      { text: "e", marks: ["__"] },
    ]);
  });

  test("a bold-italic span reads an interpolation after its italic", (context) => {
    expect(segmentsOf(context, "A */a/ {x}* end", `store x = "v"\n`).segments).toEqual([
      { text: "A " },
      { text: "a", marks: ["*", "/"] },
      { text: " ", marks: ["*"] },
      { text: "v", marks: ["*"], value: true },
      { text: " end" },
    ]);
  });

  test("a mark of any length rides whole and is written as its tag's strength", (context) => {
    const mark = "_".repeat(40);
    expect(segmentsOf(context, `A ${mark}long${mark} B`)).toEqual({
      segments: [{ text: "A " }, { text: "long", marks: [mark] }, { text: " B" }],
      text: "A <u=40>long</u> B",
    });
  });

  test("a mark with no closer styles the rest of its line", (context) => {
    expect(segmentsOf(context, "A *rest of line").segments).toEqual([{ text: "A " }, { text: "rest of line", marks: ["*"] }]);
  });

  test("an interpolation inside a span is a value run that keeps the span's marks", (context) => {
    expect(segmentsOf(context, "*far {x} away* now", `store x = "a* b"\n`)).toEqual({
      segments: [
        { text: "far ", marks: ["*"] },
        { text: "a* b", marks: ["*"], value: true },
        { text: " away", marks: ["*"] },
        { text: " now" },
      ],
      text: "<b=1>far a* b away</b> now",
    });
  });

  test("an escaped mark and a raw span ride as text, without the escape's or the span's marks", (context) => {
    expect(segmentsOf(context, "Esc \\*a\\* `raw *b*` c").segments).toEqual([
      { text: "Esc \\*a\\* " },
      { text: "raw *b*", marks: ["`"] },
      { text: " c" },
    ]);
  });

  test("a styled character cue rides the table's cue", (context) => {
    const { story, errors } = run(context, `scene start\n  *NOVA* (_sad_): Hey\n  done\nend\n`);
    expect(errors).toEqual([]);
    const [instruction] = story.currentDisplayInstructions;
    const cue = field(instruction!, "cue") as { name: StoryPart[]; parenthetical: StoryPart[] };
    expect(styleSegments(cue.name)).toEqual([{ text: "NOVA", marks: ["*"] }]);
    expect(styleSegments(cue.parenthetical)).toEqual([
      { text: "(" },
      { text: "sad", marks: ["_"] },
      { text: ")" },
    ]);
  });

  for (const [label, marker, target] of [
    ["a title line", "^:", "title"],
    ["a scene heading", "$:", "heading"],
    ["a transition", "%:", "transitional"],
  ] as const) {
    test(`${label} takes the display() path with target=${target}`, (context) => {
      const { story, errors } = run(context, `scene start\n  ${marker} SOME CONTENT\n  done\nend\n`);
      expect(errors).toEqual([]);
      const instructions = story.currentDisplayInstructions;
      expect(instructions).toHaveLength(1);
      expect(field(instructions[0]!, "target")).toBe(target);
      expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "SOME CONTENT" }]);
    });
  }

  test("block dialogue takes the display() path with the cue", (context) => {
    const { story, errors } = run(context, `scene start\n  HERO:\n    A block line.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("dialogue");
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "A block line." }]);
  });

  test("an inline sequence alternator rides the table (first pass captured)", (context) => {
    const { story, errors } = run(
      context,
      `scene start\n  The light {queue|"flickers"|"steadies"} now.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(styleSegments(field(instructions[0]!, "text") as StoryPart[])).toEqual([
      { text: "The light " },
      { text: "flickers", value: true },
      { text: " now." },
    ]);
  });
});
