import { describe, expect, test } from "vitest";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const WORTH = lines(
  "store gold = 1",
  "store bag = { coins = 3 }",
  "store label = \"purse\"",
  "",
  "function worth()",
  "  return gold + bag.coins",
  "end",
  "",
  "function same(t)",
  "  return t",
  "end",
  "",
  "scene start",
  "  & gold = gold + 1",
  "  Gold {gold}.",
  "  & bag.coins = 10",
  "  Coins {bag.coins}.",
  "  done",
  "end",
);

const PURSE = lines(
  "store bag = { coins = 3 }",
  "",
  "function purse()",
  "  local coins = bag.coins",
  "  return bag",
  "end",
  "",
  "scene start",
  "  done",
  "end",
);

describe("reactive tracking", () => {
  test("a tracked call returns its reads and passes a table by id", (context) => {
    const story = memoryStory(WORTH, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const worth = story.perform({ op: "callTracked", name: "worth", args: [], as: "worth" });
    expect(worth).toMatchObject({
      ok: true,
      values: [{ kind: "value", value: 4 }],
      reads: { globals: ["bag", "gold"], tables: ["globals-1"], otherTables: 0 },
    });
    const same = story.perform({ op: "callTracked", name: "same", args: [{ kind: "table", table: "globals-1" }], as: "same" });
    expect(same).toMatchObject({ ok: true, values: [{ kind: "table", table: "globals-1" }] });
  });

  test("the changed set holds what was written, and a restored set returns", (context) => {
    const story = memoryStory(WORTH, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    expect(runText(story)).toBe("Gold 2.");
    expect(story.perform({ op: "takeChanges", as: "gold" })).toEqual({
      op: "takeChanges",
      globals: ["gold"],
      tables: [],
      otherTables: 0,
    });
    expect(runText(story)).toBe("Coins 10.");
    story.perform({ op: "setGlobal", name: "label", value: "wallet" });
    const coins = story.perform({ op: "takeChanges", as: "coins" });
    expect(coins).toEqual({ op: "takeChanges", globals: ["label"], tables: ["globals-1"], otherTables: 0 });
    expect(story.perform({ op: "takeChanges", as: "none" })).toEqual({ op: "takeChanges", globals: [], tables: [], otherTables: 0 });
    story.perform({ op: "restoreChanges", changes: "coins" });
    expect(story.perform({ op: "takeChanges", as: "restored" })).toEqual({ ...coins });
  });

  test("counts a table first named in its own values among other tables", (context) => {
    const story = memoryStory(PURSE, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    const purse = story.perform({ op: "callTracked", name: "purse", args: [], as: "purse" });
    expect(purse).toMatchObject({
      ok: true,
      values: [{ kind: "table", table: "purse-1" }],
      reads: { globals: ["bag"], tables: [], otherTables: 1 },
    });
    const again = story.perform({ op: "callTracked", name: "purse", args: [], as: "again" });
    expect(again).toMatchObject({
      ok: true,
      values: [{ kind: "table", table: "purse-1" }],
      reads: { globals: ["bag"], tables: ["purse-1"], otherTables: 0 },
    });
  });

  test("nothing is read or changed while tracking is off", (context) => {
    const story = memoryStory(WORTH, context);
    const worth = story.perform({ op: "callTracked", name: "worth", args: [], as: "worth" });
    expect(worth).toMatchObject({ ok: true, reads: { globals: [], tables: [], otherTables: 0 } });
    runText(story);
    expect(story.perform({ op: "takeChanges", as: "none" })).toEqual({ op: "takeChanges", globals: [], tables: [], otherTables: 0 });
  });
});
