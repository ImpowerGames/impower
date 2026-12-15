import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { makeRuntimeStoryFromSource, type CorpusStory } from "../runtime/runtimeRecordingHarness";
import { ObjectValue } from "../../src/runtime/Value";
import { PartMark } from "../../src/runtime/PartsValue";
import { plainText, type StoryPart } from "../../src/display/storyParts";
import { styleSegments } from "./styleSegments";
import type { ProgramRoot } from "../../src/program/ProgramRoot";

function compile(source: string): ProgramRoot {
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
    throw new Error("display serialization fixture failed to compile");
  }
  return result.program.chunks;
}

function field(obj: ObjectValue, key: string): unknown {
  return (obj.value?.get(key) as { value?: unknown } | undefined)?.value;
}


describe("display() output-stream serialization", () => {
  test("a checkpoint on a display beat round-trips the instruction table", () => {
    const compiled = compile(`store score = 7
scene start
  & display({ target = "action", text = "Hi.", value = score })
  done
end
`);

    const storyA = testStory(compiled);
    const errorsA: string[] = [];
    storyA.onError = (m) => errorsA.push(m);
    storyA.Continue();
    expect(errorsA).toEqual([]);
    expect(storyA.currentDisplayInstructions).toHaveLength(1);

    const savedJson = storyA.state.ToJson() as string;

    const storyB = testStory(compiled);
    const errorsB: string[] = [];
    storyB.onError = (m) => errorsB.push(m);
    storyB.state.LoadJson(savedJson);
    expect(errorsB).toEqual([]);

    const restored = storyB.currentDisplayInstructions;
    expect(restored).toHaveLength(1);
    const table = restored[0]!;
    expect(table).toBeInstanceOf(ObjectValue);
    expect(field(table, "target")).toBe("action");
    expect(field(table, "text")).toEqual([{ kind: "value", text: "Hi." }]);
    expect(field(table, "value")).toBe(7);
    expect((storyB.currentText ?? "").trim()).toBe("Hi.");
  });

  test("a private use character a script writes is text, and survives a save", () => {
    const compiled = compile(`scene start\n  A \u{e000}\u{e004}\u{e1ff} *b* c.\n  done\nend\n`);
    const story = testStory(compiled);
    story.Continue();
    expect(story.currentText.trim()).toBe("A \u{e000}\u{e004}\u{e1ff} b c.");
    expect(styleSegments(story.currentParts)).toEqual([
      { text: "A \u{e000}\u{e004}\u{e1ff} " },
      { text: "b", marks: ["*"] },
      { text: " c.\n" },
    ]);
    const loaded = testStory(compiled);
    loaded.state.LoadJson(story.state.ToJson() as string);
    expect(loaded.currentParts).toEqual(story.currentParts);
  });
});

function loadStored(story: CorpusStory, name: string, save: string): void {
  const record = story.perform({ op: "loadSave", save: story.store(name, save) });
  if (!record.ok) {
    throw new Error(`The save could not be loaded: ${record.failure.message}`);
  }
}

describe("a save made now", () => {
  test.each([
    ["a styled value", `store x = "first"\nscene start\n  queue\n  | A *{x}*\n    B **{x}**\n  | Other.\n  end\n  Next.\n  done\nend\n`],
    ["a plain value", `store x = "first"\nscene start\n  queue\n  | A {x}\n    {x} B\n  | Other.\n  end\n  Next.\n  done\nend\n`],
  ])("inside an alternator's arm with %s resumes inside the arm", (_name, source) => {
    const compiled = compile(source);
    const story = testStory(compiled);
    story.keepBeatSnapshots = true;
    story.Continue();
    const text = story.currentText;
    const save = story.toSave();
    const remaining: string[] = [];
    while (story.canContinue) {
      story.Continue();
      remaining.push(story.currentText ?? "");
    }
    const loaded = testStory(compiled);
    loaded.loadSave(save);
    expect(loaded.currentText).toBe(text);
    const after: string[] = [];
    while (loaded.canContinue) {
      loaded.Continue();
      after.push(loaded.currentText ?? "");
    }
    expect(after).toEqual(remaining);
    expect(remaining).toHaveLength(3);
  });

  test("taken just after the run that opens a value resumes after it, not before", () => {
    const compiled = compile(
      `scene start\n  A *{queue | "literal" | "literal" end}* B \`\`raw \`x\` y\`\`.\n  done\nend\n`,
    );
    const story = testStory(compiled);
    const valueOpened = () =>
      story.state.outputStream.some((obj) => obj instanceof PartMark && obj.mark.kind === "valueOpen");
    for (let guard = 0; !valueOpened() && guard < 1000; guard++) story.Step();
    expect(valueOpened()).toBe(true);
    const save = story.saveOfSnapshot(story.capture())!;
    const anchors = JSON.stringify(JSON.parse(save).beats).match(/\[\d+,"[0-9a-f]{16}",\d+\]/g);
    expect(anchors?.length).toBeGreaterThan(0);
    const loaded = testStory(compiled);
    loaded.loadSave(save);
    expect(loaded.currentParts).toEqual(story.currentParts);
    for (let guard = 0; story.canContinue && guard < 1000; guard++) {
      story.Step();
      loaded.Step();
    }
    expect(loaded.canContinue).toBe(false);
    expect(loaded.currentParts).toEqual(story.currentParts);
    const values = (loaded.currentParts as readonly StoryPart[]).filter((run) => run.kind === "value");
    expect(values.map((run) => plainText([run]))).toEqual(["literal"]);
  });

  test("on a dialogue beat keeps its cue's name and parenthetical runs", () => {
    const compiled = compile(
      `define ada as image with\n  src = "https://example.com/ada.png"\nend\n\nscene start\n  ADA *the* [[show portrait ada]] (very /softly/):\n    Hello.\n  done\nend\n`,
    );
    const story = testStory(compiled);
    story.keepBeatSnapshots = true;
    story.Continue();
    const cueOf = (instructions: readonly ObjectValue[]) => {
      const cue = instructions.map((table) => field(table, "cue")).find(Boolean) as ObjectValue["value"];
      const read = (key: string) => (cue?.get(key) as { value?: unknown } | undefined)?.value;
      return { name: read("name"), parenthetical: read("parenthetical"), speaker: read("speaker") };
    };
    const cue = cueOf(story.currentDisplayInstructions);
    expect(cue.name).toEqual([
      { kind: "text", text: "ADA " },
      { kind: "tag", tag: { name: "b", argument: "1", level: 1, look: { "text-weight": "700" } } },
      { kind: "text", text: "the" },
      { kind: "tag", tag: { name: "b", closes: true } },
      {
        kind: "directive",
        directive: { kind: "image", control: "show", target: "portrait", assets: ["ada"], clauses: {} },
      },
    ]);
    expect(plainText(cue.parenthetical as StoryPart[])).toBe("(very softly)");
    const loaded = testStory(compiled);
    loaded.loadSave(story.toSave());
    expect(cueOf(loaded.currentDisplayInstructions)).toEqual(cue);
    expect(loaded.currentParts).toEqual(story.currentParts);
  });

  test("with a styled choice on screen keeps the choice's runs", (context) => {
    const source = `scene start\n  The gate.\n  choose\n    + *Go* [**now**] there\n      Gone.\n      done\n  end\nend\n`;
    const { story } = makeRuntimeStoryFromSource(source, context);
    story.ContinueMaximally();
    const runs = story.currentChoices.map((choice) => choice.parts);
    expect(styleSegments(runs[0] as readonly StoryPart[])).toEqual([
      { text: "Go", marks: ["*"] },
      { text: " " },
      { text: "now", marks: ["**"] },
    ]);
    const { story: loaded } = makeRuntimeStoryFromSource(source, context);
    loadStored(loaded, "menu", story.state.ToJson());
    while (loaded.canContinue) loaded.Continue();
    expect(loaded.currentChoices.map((choice) => choice.parts)).toEqual(runs);
    expect(loaded.currentChoices.map((choice) => choice.text)).toEqual(["Go now"]);
  });
});
