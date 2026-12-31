import { describe, expect, test } from "vitest";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const SHOP = lines(
  "store gold = 0",
  "store bag = { coins = 0 }",
  "",
  "scene start",
  "  First.",
  "  & gold = gold + 1",
  "  & bag.coins = bag.coins + 2",
  "  -> shop",
  "end",
  "",
  "scene shop",
  "  Shop {gold} {bag.coins} {math.random(1, 6)}.",
  "  done",
  "end",
);

describe("write tracking", () => {
  test("summarizes the writes, visits, calls and draws of a stretch of running", (context) => {
    const story = memoryStory(SHOP, context);
    const globals = story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const bag = globals.variables!.find((variable) => variable.name === "bag")!.value;
    expect(bag).toEqual({ kind: "table", table: "globals-1" });
    story.perform({ op: "trackWrites", tracking: "on" });
    expect(runText(story)).toBe("First.");
    const first = story.perform({ op: "takeWriteSummary" });
    expect(first.globals).toEqual([]);
    expect(first.tables).toEqual([]);
    expect(first.random).toBe(false);
    expect(runText(story)).toMatch(/^Shop 1 2 [1-6]\.$/);
    const shop = story.perform({ op: "takeWriteSummary" });
    expect(shop.globals).toEqual(["gold"]);
    expect(shop.tables).toEqual(["globals-1"]);
    expect(shop.otherTables).toBe(0);
    expect(shop.visits).toContain("visits:shop");
    expect(shop.random).toBe(true);
    expect(shop.calls).toBeGreaterThan(0);
    const empty = story.perform({ op: "takeWriteSummary" });
    expect(empty).toMatchObject({ globals: [], tables: [], otherTables: 0, captures: 0, visits: [], calls: 0, random: false });
  });

  test("counts the line a shown table is given as a write and not as a change, and a list the library makes as neither", (context) => {
    const story = memoryStory(
      lines(
        'store shown = { parts = { "Loud", { tag = "loud" } } }',
        "store list = { 3, 1, 2 }",
        "store made = 0",
        "",
        "scene start",
        "  First.",
        "  & display(shown)",
        "  & made = list:sort()",
        "  Last.",
        "  done",
        "end",
      ),
      context,
    );
    const globals = story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const shown = globals.variables!.find((variable) => variable.name === "shown")!.value;
    expect(shown).toEqual({ kind: "table", table: "globals-1" });
    story.perform({ op: "trackWrites", tracking: "on" });
    story.perform({ op: "trackChanges", tracking: "on" });
    expect(runText(story)).toBe("First.");
    story.perform({ op: "takeWriteSummary" });
    story.perform({ op: "takeChanges", as: "first" });

    expect(runText(story)).toBe("Loud");
    expect(story.perform({ op: "takeWriteSummary" })).toMatchObject({ globals: [], tables: ["globals-1"], otherTables: 0 });
    expect(story.perform({ op: "takeChanges", as: "joined" })).toMatchObject({ globals: [], tables: [], otherTables: 0 });

    expect(runText(story)).toBe("Last.");
    expect(story.perform({ op: "takeWriteSummary" })).toMatchObject({ globals: ["made"], tables: [], otherTables: 0 });
    expect(story.perform({ op: "takeChanges", as: "made" })).toMatchObject({ globals: ["made"], tables: [], otherTables: 0 });
  });

  test("summarizes nothing while tracking is off", (context) => {
    const story = memoryStory(SHOP, context);
    expect(runText(story)).toBe("First.");
    runText(story);
    expect(story.perform({ op: "takeWriteSummary" })).toEqual({
      op: "takeWriteSummary",
      globals: [],
      tables: [],
      otherTables: 0,
      captures: 0,
      visits: [],
      calls: 0,
      random: false,
    });
  });
});
