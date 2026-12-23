import { expect, test } from "vitest";
import { lines, mainFile, memoryStory, runText } from "./memoryRecordingHarness";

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

const HUNT = (defined: boolean, first: readonly string[] = []) =>
  lines(
    "define foe {",
    "  store hp = 5",
    "}",
    "",
    "define foe.goblin {",
    "}",
    "",
    ...(defined ? ["define foe.hp {", "  mark = 8", "}", ""] : []),
    "scene start",
    ...first,
    "  One {foe.goblin.hp}.",
    "  & foe.goblin.hp = 3",
    "  Two {foe.goblin.hp}.",
    `  Three {foe.goblin.hp} {spawned()}${defined ? " {foe.hp.mark}" : ""}.`,
    "end",
    "",
    "function spawned()",
    "  local rat = new foe()",
    "  return rat.hp",
    "end",
  );

test.for([
  ["removed", true, "Three 3 5."],
  ["added", false, "Three 3 5 8."],
] as const)(
  "a save loads into the script with the define of that name %s",
  ([, defined, expected], context) => {
    const story = memoryStory(HUNT(defined), context);
    expect([runText(story), runText(story)]).toEqual(["One 5.", "Two 3."]);
    expect(story.perform({ op: "toSave", gameVersion: "", as: "at-two" })).toEqual({ op: "toSave", ok: true });
    expect(story.edit(mainFile(HUNT(!defined)))).toMatchObject({ ok: true });
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true });
    expect(runText(story)).toBe(expected);
  },
);

test("the save values list the type's stored field, and a change to it leaves the define of that name", (context) => {
  const story = memoryStory(HUNT(true), context);
  expect(runText(story)).toBe("One 5.");
  const key = "store:foe.hp";
  const listed = story.perform({ op: "saveValues" }).values;
  expect(listed.find((value) => value.key === key)).toEqual({ key, value: 5 });
  expect(story.perform({ op: "applySaveValues", changes: [{ key, value: 9 }] })).toEqual({
    op: "applySaveValues",
    skipped: [],
  });
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 9 8."]);
});

const HP = "store:foe.hp";

const changedHp = (story: ReturnType<typeof memoryStory>, value: number | null) =>
  expect(story.perform({ op: "applySaveValues", changes: [{ key: HP, value }] })).toEqual({
    op: "applySaveValues",
    skipped: [],
  });

test("a save keeps a change to the type's stored field, and loading it puts back the value it holds", (context) => {
  const story = memoryStory(HUNT(true), context);
  expect(runText(story)).toBe("One 5.");
  expect(story.perform({ op: "toSave", gameVersion: "", as: "with-5" })).toEqual({ op: "toSave", ok: true });
  changedHp(story, 9);
  expect(story.perform({ op: "toSave", gameVersion: "", as: "with-9" })).toEqual({ op: "toSave", ok: true });
  expect(story.perform({ op: "loadSave", save: "with-5" })).toMatchObject({ ok: true });
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 5 8."]);
  expect(story.perform({ op: "loadSave", save: "with-9" })).toMatchObject({ ok: true });
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 9 8."]);
});

test("a snapshot taken before a change to the type's stored field restores the field", (context) => {
  const story = memoryStory(HUNT(true), context);
  expect(runText(story)).toBe("One 5.");
  story.perform({ op: "captureBeat", kind: "keyframe", as: "one" });
  changedHp(story, 9);
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 9 8."]);
  expect(story.perform({ op: "restore", snapshot: "one", placement: "exact" })).toEqual({ op: "restore", ok: true });
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 5 8."]);
});

test("a value a script gave the type's stored field loads into the script with the define added", (context) => {
  const story = memoryStory(HUNT(false, ["  & foe.hp = 9"]), context);
  expect(runText(story)).toBe("One 5.");
  expect(story.perform({ op: "toSave", gameVersion: "", as: "at-one" })).toEqual({ op: "toSave", ok: true });
  expect(story.edit(mainFile(HUNT(true)))).toMatchObject({ ok: true });
  expect(story.perform({ op: "loadSave", save: "at-one" })).toMatchObject({ ok: true });
  expect([runText(story), runText(story)]).toEqual(["Two 3.", "Three 3 9 8."]);
});

test("a stored field changed to nil is no entry of what `new` makes, with the define or without it", (context) => {
  const script = (defined: boolean) =>
    lines(
      "define foe {",
      "  store hp = 5",
      "}",
      "",
      ...(defined ? ["define foe.hp {", "}", ""] : []),
      "scene start",
      "  One.",
      "  Two {entries()}.",
      "end",
      "",
      "function entries()",
      "  local count = 0",
      "  for k in pairs(new foe()) do",
      "    count = count + 1",
      "  end",
      "  return count",
      "end",
    );
  for (const defined of [false, true]) {
    const story = memoryStory(script(defined), context);
    expect(runText(story)).toBe("One.");
    changedHp(story, null);
    expect(runText(story)).toBe("Two 0.");
  }
});
