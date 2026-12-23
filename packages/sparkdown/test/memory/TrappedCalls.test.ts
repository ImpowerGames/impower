import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const STORY = lines(
  "store hp = 10",
  "store bag = { coins = 3 }",
  "",
  "function raises()",
  "  local seen = hp",
  "  error('no')",
  "end",
  "",
  "function calls()",
  "  local seen = bag.coins",
  "  return raises()",
  "end",
  "",
  "function edge(t)",
  "  return t.sword.edge",
  "end",
  "",
  "function writes()",
  "  hp = 4",
  "  bag.coins = 9",
  "  error('no')",
  "end",
  "",
  "function both()",
  "  return hp, bag.coins",
  "end",
  "",
  "function nothing()",
  "  local seen = hp",
  "end",
  "",
  "function long(last)",
  "  local counted = 0",
  "  for i = 1, last do",
  `    counted = counted${" + 1".repeat(400)}`,
  "  end",
  "  return counted",
  "end",
  "",
  "scene start",
  "  First.",
  "  Health {hp}, coins {bag.coins}.",
  "end",
  "",
  "scene aside",
  "  Aside.",
  "end",
);

const call = (story: CorpusStory, name: string, trapped: boolean, args: readonly number[] = []) => {
  const step = { op: "callTracked", name, args: args.map((value) => ({ kind: "value", value }) as const) } as const;
  return story.perform(trapped ? { ...step, trapped, as: `${name}-trapped` } : { ...step, as: name });
};

const standing = (story: CorpusStory) => {
  const { untouched, ...stands } = story.perform({ op: "standing" });
  return stands;
};

const reading = (...globals: readonly string[]) => ({ globals });

describe("a trapped call that raises", () => {
  test.for([
    ["an error of its own", "raises", [], reading("hp")],
    ["an error of a function it calls", "calls", [], reading("bag", "hp")],
    ["a field of a value that has none", "edge", [3], reading()],
  ] as const)("answers raised with no diagnostic, and the story goes on: %s", ([, name, args, reads], context) => {
    const story = memoryStory(STORY, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    expect(runText(story)).toBe("First.");
    const before = standing(story);
    expect(call(story, name, true, args)).toMatchObject({
      ok: false,
      failure: { kind: "raised", diagnostics: [], reads },
    });
    expect(standing(story)).toEqual(before);
    expect(runText(story)).toBe("Health 10, coins 3.");
  });

  test("ends the story without the option, and reports the error", (context) => {
    const story = memoryStory(STORY, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    expect(runText(story)).toBe("First.");
    expect(call(story, "raises", false)).toMatchObject({
      ok: false,
      failure: { kind: "raised", diagnostics: [{ severity: "error", message: "no" }], reads: reading("hp") },
    });
    expect(standing(story)).toMatchObject({ status: "stopped" });
  });

  test("keeps what it wrote before the error, in the story and in the changed set", (context) => {
    const story = memoryStory(STORY, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    expect(runText(story)).toBe("First.");
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    story.perform({ op: "takeChanges", as: "before" });
    expect(call(story, "writes", true)).toMatchObject({ ok: false, failure: { kind: "raised", diagnostics: [] } });
    expect(story.perform({ op: "takeChanges", as: "after" })).toMatchObject({ globals: ["hp"], tables: ["globals-1"] });
    expect(runText(story)).toBe("Health 4, coins 9.");
  });

  test("leaves a story that has ended with the ending it had", (context) => {
    const story = memoryStory(STORY, context);
    expect(runText(story)).toBe("First.");
    expect(runText(story)).toBe("Health 10, coins 3.");
    story.perform({ op: "run" });
    const ended = standing(story);
    expect(call(story, "raises", true)).toMatchObject({ ok: false, failure: { kind: "raised", diagnostics: [] } });
    expect(standing(story)).toEqual(ended);
    expect(call(story, "both", true)).toMatchObject({ ok: true, values: [{ value: 10 }, { value: 3 }] });
  });

  test("takes a function and no scene", (context) => {
    const story = memoryStory(STORY, context);
    expect(call(story, "aside", true)).toMatchObject({ ok: false, failure: { kind: "unknownFunction" } });
    expect(call(story, "aside", false)).toMatchObject({ ok: true });
  });

  test("answers for a scene as for a name nothing has while the story is paused inside a line", (context) => {
    const story = memoryStory(STORY, context);
    expect(story.perform({ op: "run", options: { steps: 1 } }).standing.status).toBe("paused");
    expect(call(story, "aside", true)).toMatchObject({ ok: false, failure: { kind: "unknownFunction" } });
    expect(call(story, "both", true)).toMatchObject({ ok: false, failure: { kind: "paused" } });
  });
});

describe("a trapped call that raises nothing", () => {
  test.for([
    ["two values", "both", []],
    ["no value", "nothing", []],
    ["a run of more than 100,000 steps", "long", [200]],
  ] as const)("answers as the call without the option does: %s", ([, name, args], context) => {
    const story = memoryStory(STORY, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    const plain = call(story, name, false, args);
    expect(plain).toMatchObject({ ok: true });
    expect(call(story, name, true, args)).toEqual(plain);
    expect(runText(story)).toBe("First.");
  });
});
