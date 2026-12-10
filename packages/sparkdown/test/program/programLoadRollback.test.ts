import { describe, expect, it } from "vitest";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import type { IntValue } from "../../src/runtime/Value";
import { compileScript } from "./programHarness";

const SCRIPT = [
  "store gold = 1",
  "scene start",
  "  & gold = 5",
  "  & spin()",
  "  choose",
  "    * Take left",
  "      Left.",
  "    * Take right",
  "      Right.",
  "  end",
  "  fin",
  "end",
  "",
  "function spin()",
  "  for i = 1, 2000 do",
  "  end",
  "end",
  "",
].join("\n");

const rootOf = (): ProgramRoot => compileScript(SCRIPT).program.chunks!;

const storyOf = (root: ProgramRoot): ProgramStory => {
  const story = new ProgramStory(root);
  story.keepBeatSnapshots = true;
  return story;
};

describe("a load that throws leaves the story it was given", () => {
  it("keeps the ending of a finished story when the save fails to decode", () => {
    const story = storyOf(rootOf());
    story.ContinueMaximally();
    story.ChooseChoiceIndex(0);
    story.ContinueMaximally();
    expect(story.ending).toBe("fin");
    const corrupt = JSON.parse(story.toSave(""));
    corrupt.beats[0].counts = [null];
    const save = JSON.stringify(corrupt);
    expect(() => story.checkSave(save)).not.toThrow();
    expect(() => story.loadSave(save)).toThrow();
    expect(story.ending).toBe("fin");
  });

  it("goes on with the line it was running, and reports what that line wrote, when the choice replay throws", () => {
    const root = rootOf();
    const source = storyOf(root);
    source.ContinueMaximally();
    source.ChooseChoiceIndex(0);
    const incoming = source.toSave("");

    const story = storyOf(root);
    const changed: string[] = [];
    story.variablesState.ObserveVariableChange((name) => changed.push(name));
    story.ContinueAsync();
    const gold = () => (story.variablesState.GetVariableWithName("gold") as IntValue | null)?.value;
    while (gold() !== 5) story.ContinueAsync();
    expect(story.asyncContinueComplete).toBe(false);
    const at = story.currentAddress;
    story.onExecute = () => {
      throw new Error("stop replay");
    };
    expect(() => story.loadSave(incoming)).toThrow("stop replay");
    story.onExecute = null;
    expect(story.currentAddress).toBe(at);
    expect(story.asyncContinueComplete).toBe(false);
    while (!story.asyncContinueComplete) story.ContinueAsync();
    expect(story.currentChoices.map((choice) => choice.text)).toEqual(["Take left", "Take right"]);
    expect(changed).toContain("gold");
  });
});
