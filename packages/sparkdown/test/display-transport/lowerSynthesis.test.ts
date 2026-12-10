import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { ObjectValue } from "../../src/runtime/Value";
import { styleRuns } from "./styleRuns";
import { writtenRuns, type DisplayRun } from "../../src/display/displayRuns";
import { plainTableValue, shownRuns } from "../runtime/runtimeTestHarness";

function run(source: string) {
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
    throw new Error("lower-synthesis fixture failed to compile");
  }
  const story = testStory(result.program.chunks);
  const errors: string[] = [];
  story.onError = (m) => errors.push(m);
  story.Continue();
  return { story, errors };
}

function field(obj: ObjectValue, key: string): unknown {
  return (obj.value?.get(key) as { value?: unknown } | undefined)?.value;
}

const cueOf = (obj: ObjectValue): unknown => plainTableValue(field(obj, "cue"));

describe("lowerer synthesis: display() from authored prose", () => {
  test("a plain action line lowers to a display() call", () => {
    const { story, errors } = run(`scene start\n  The room is quiet.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("action");
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "The room is quiet." }]);
    expect((story.currentText ?? "").trim()).toBe("The room is quiet.");
  });

  test("interpolation rides the table as a live-value string", () => {
    const { story, errors } = run(
      `store score = 5\nscene start\n  You have {score} gold.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("action");
    expect(styleRuns(field(instructions[0]!, "text") as DisplayRun[])).toEqual([
      { text: "You have " },
      { text: "5", value: true },
      { text: " gold." },
    ]);
    expect((story.currentText ?? "").trim()).toBe("You have 5 gold.");
  });

  test("a dialogue line carries target=dialogue + the character cue", () => {
    const { story, errors } = run(`scene start\n  HERO: Hello there.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("dialogue");
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "Hello there." }]);
  });

  test("a line-end `>` split emits one display() call per beat", () => {
    const { story, errors } = run(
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

  test("an inline conditional rides the table (evaluated at call time)", () => {
    const { story, errors } = run(
      `scene start\n  You feel {if 2 > 1 then "great" else "bad"} today.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(styleRuns(field(instructions[0]!, "text") as DisplayRun[])).toEqual([
      { text: "You feel " },
      { text: "great", value: true },
      { text: " today." },
    ]);
  });

  test("an inline [[asset]] directive rides as text in the table", () => {
    const { story, errors } = run(
      `define BG as image with\n  src = "x"\nend\nscene start\n  The sun rises. [[show backdrop BG]]\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(shownRuns(field(instructions[0]!, "text") as DisplayRun[])).toBe(
      "The sun rises. [[show backdrop BG]]",
    );
    expect((field(instructions[0]!, "text") as DisplayRun[]).at(-1)).toEqual({
      kind: "directive",
      directive: { kind: "image", control: "show", target: "backdrop", assets: ["BG"], clauses: {} },
    });
  });

  test("a trailing # tag rides the call's table", () => {
    const { story, errors } = run(`scene start\n  The bell rings. # ominous\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "The bell rings." }]);
    expect(story.currentTags).toEqual(["ominous"]);
  });

  const runsOf = (line: string, prefix = "") => {
    const { story, errors } = run(`${prefix}scene start\n  ${line}\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    return {
      runs: styleRuns(field(instructions[0]!, "text") as DisplayRun[]),
      text: writtenRuns(story.currentRuns).trim(),
    };
  };

  test("a styled span rides the table as a run with its marks, and the text writes it as its tag", () => {
    expect(runsOf("This is **bold** here.")).toEqual({
      runs: [
        { text: "This is " },
        { text: "bold", marks: ["**"] },
        { text: " here." },
      ],
      text: "This is <b=2>bold</b> here.",
    });
  });

  test("nested spans and mark lengths ride as the grammar reads them", () => {
    expect(runsOf("A **a /b/ c** ~~~d~~~ __e__").runs).toEqual([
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

  test("a bold-italic span reads an interpolation after its italic", () => {
    expect(runsOf("A */a/ {x}* end", `store x = "v"\n`).runs).toEqual([
      { text: "A " },
      { text: "a", marks: ["*", "/"] },
      { text: " ", marks: ["*"] },
      { text: "v", marks: ["*"], value: true },
      { text: " end" },
    ]);
  });

  test("a mark of any length rides whole and is written as its tag's strength", () => {
    const mark = "_".repeat(40);
    expect(runsOf(`A ${mark}long${mark} B`)).toEqual({
      runs: [{ text: "A " }, { text: "long", marks: [mark] }, { text: " B" }],
      text: "A <u=40>long</u> B",
    });
  });

  test("a mark with no closer styles the rest of its line", () => {
    expect(runsOf("A *rest of line").runs).toEqual([{ text: "A " }, { text: "rest of line", marks: ["*"] }]);
  });

  test("an interpolation inside a span is a value run that keeps the span's marks", () => {
    expect(runsOf("*far {x} away* now", `store x = "a* b"\n`)).toEqual({
      runs: [
        { text: "far ", marks: ["*"] },
        { text: "a* b", marks: ["*"], value: true },
        { text: " away", marks: ["*"] },
        { text: " now" },
      ],
      text: "<b=1>far a* b away</b> now",
    });
  });

  test("an escaped mark and a raw span ride as text, without the escape's or the span's marks", () => {
    expect(runsOf("Esc \\*a\\* `raw *b*` c").runs).toEqual([
      { text: "Esc \\*a\\* " },
      { text: "raw *b*", marks: ["`"] },
      { text: " c" },
    ]);
  });

  test("a styled character cue rides the table's cue", () => {
    const { story, errors } = run(`scene start\n  *NOVA* (_sad_): Hey\n  done\nend\n`);
    expect(errors).toEqual([]);
    const [instruction] = story.currentDisplayInstructions;
    const cue = (field(instruction!, "cue") as Map<string, { value?: unknown }>);
    expect(styleRuns(cue.get("name")!.value as DisplayRun[])).toEqual([{ text: "NOVA", marks: ["*"] }]);
    expect(styleRuns(cue.get("parenthetical")!.value as DisplayRun[])).toEqual([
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
    test(`${label} takes the display() path with target=${target}`, () => {
      const { story, errors } = run(`scene start\n  ${marker} SOME CONTENT\n  done\nend\n`);
      expect(errors).toEqual([]);
      const instructions = story.currentDisplayInstructions;
      expect(instructions).toHaveLength(1);
      expect(field(instructions[0]!, "target")).toBe(target);
      expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "SOME CONTENT" }]);
    });
  }

  test("block dialogue takes the display() path with the cue", () => {
    const { story, errors } = run(`scene start\n  HERO:\n    A block line.\n  done\nend\n`);
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(field(instructions[0]!, "target")).toBe("dialogue");
    expect(cueOf(instructions[0]!)).toEqual({ name: [{ kind: "text", text: "HERO" }] });
    expect(field(instructions[0]!, "text")).toEqual([{ kind: "text", text: "A block line." }]);
  });

  test("an inline sequence alternator rides the table (first pass captured)", () => {
    const { story, errors } = run(
      `scene start\n  The light {queue|"flickers"|"steadies"} now.\n  done\nend\n`,
    );
    expect(errors).toEqual([]);
    const instructions = story.currentDisplayInstructions;
    expect(instructions).toHaveLength(1);
    expect(styleRuns(field(instructions[0]!, "text") as DisplayRun[])).toEqual([
      { text: "The light " },
      { text: "flickers", value: true },
      { text: " now." },
    ]);
  });
});
