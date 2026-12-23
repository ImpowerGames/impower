import { expect, test } from "vitest";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const SOURCE = lines(
  "define foe {",
  "  store hp = 5",
  "  look = { eyes = 2 }",
  "}",
  "",
  "define foe.goblin {",
  "}",
  "",
  "define foe.hp {",
  "}",
  "",
  "define foe.look {",
  "}",
  "",
  "scene start",
  "  One {foe.goblin.hp} {foe.goblin.look.eyes}.",
  "  & foe.goblin.hp = 3",
  "  Two {foe.goblin.hp} {foe.goblin.look.eyes}.",
  "  Three {foe.goblin.hp} {foe.goblin.look.eyes} {foe.hp.hp}.",
  "end",
);

test("a save keeps the fields a type shares a name with a define over", (context) => {
  const story = memoryStory(SOURCE, context);
  expect([runText(story), runText(story)]).toEqual(["One 5 2.", "Two 3 2."]);
  expect(story.perform({ op: "toSave", gameVersion: "", as: "at-two" })).toEqual({ op: "toSave", ok: true });
  expect(runText(story)).toBe("Three 3 2 5.");
  expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true, report: { exact: true } });
  expect(runText(story)).toBe("Three 3 2 5.");
});
