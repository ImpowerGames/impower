import { describe, expect, test } from "vitest";
import type { ArgumentStep } from "../corpus/caseFormat";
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

const LOCALS = lines(
  "store hp = 10",
  "store bag = { coins = 3 }",
  "",
  "function parameter(hp)",
  "  return hp",
  "end",
  "",
  "function parameterField(bag)",
  "  return bag.coins",
  "end",
  "",
  "function plainLocal()",
  "  local hp = 1",
  "  return hp",
  "end",
  "",
  "function loopLocal()",
  "  local sum = 0",
  "  for i = 1, 3 do",
  "    sum = sum + i",
  "  end",
  "  return sum",
  "end",
  "",
  "function captured(hp)",
  "  local inner = function()",
  "    return hp",
  "  end",
  "  return inner()",
  "end",
  "",
  "function assignsOnly()",
  "  hp = 10",
  "  return 1",
  "end",
  "",
  "function localAndGlobal()",
  "  local x = 1",
  "  return x + hp",
  "end",
  "",
  "scene start",
  "  done",
  "end",
);

const GLOBALS = lines(
  "store hp = 10",
  "store bag = { coins = 3 }",
  "store pick = five",
  "",
  "function five()",
  "  return 5",
  "end",
  "",
  "function six()",
  "  return 6",
  "end",
  "",
  "function localFromGlobal()",
  "  local hp = hp",
  "  return hp",
  "end",
  "",
  "function beforeShadow()",
  "  local first = hp",
  "  local hp = 1",
  "  return first + hp",
  "end",
  "",
  "function afterShadow()",
  "  do",
  "    local hp = 1",
  "  end",
  "  return hp",
  "end",
  "",
  "function globalInClosure()",
  "  local inner = function()",
  "    return hp",
  "  end",
  "  return inner()",
  "end",
  "",
  "function pastShadow()",
  "  local hp = 1",
  "  return _G.hp",
  "end",
  "",
  "function pastShadowByKey()",
  "  local hp = \"hp\"",
  "  return _G[hp]",
  "end",
  "",
  "function pastShadowRaw()",
  "  local hp = 1",
  "  return rawget(_G, \"hp\")",
  "end",
  "",
  "function missingName()",
  "  return later",
  "end",
  "",
  "function missingField()",
  "  return _G.later",
  "end",
  "",
  "function calledVariable()",
  "  return pick()",
  "end",
  "",
  "function field()",
  "  return bag.coins",
  "end",
  "",
  "function library()",
  "  return math.floor(hp)",
  "end",
  "",
  "function assign()",
  "  hp = 20",
  "  bag = { coins = 8 }",
  "  pick = six",
  "  _G.later = 7",
  "  _G.math = { floor = function(n) return 99 end }",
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
    expect(same).toMatchObject({
      ok: true,
      values: [{ kind: "table", table: "globals-1" }],
      reads: { globals: [], tables: [], otherTables: 0 },
    });
  });

  test("a tracked call lists no parameter and no local among its globals", (context) => {
    const story = memoryStory(LOCALS, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const globalsRead = (name: string, args: readonly ArgumentStep[] = []) => {
      const called = story.perform({ op: "callTracked", name, args, as: name.toLowerCase() });
      return called.ok ? called.reads.globals : called.failure;
    };
    expect(globalsRead("parameter", [{ kind: "value", value: 1 }])).toEqual([]);
    expect(globalsRead("parameterField", [{ kind: "table", table: "globals-1" }])).toEqual([]);
    expect(globalsRead("plainLocal")).toEqual([]);
    expect(globalsRead("loopLocal")).toEqual([]);
    expect(globalsRead("captured", [{ kind: "value", value: 1 }])).toEqual([]);
    expect(globalsRead("assignsOnly")).toEqual([]);
    expect(globalsRead("localAndGlobal")).toEqual(["hp"]);
  });

  test("a tracked call lists every global whose assignment changes its result", (context) => {
    const story = memoryStory(GLOBALS, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    const readers = [
      { name: "localFromGlobal", reads: ["hp"], before: 10, after: 20 },
      { name: "beforeShadow", reads: ["hp"], before: 11, after: 21 },
      { name: "afterShadow", reads: ["hp"], before: 10, after: 20 },
      { name: "globalInClosure", reads: ["hp"], before: 10, after: 20 },
      { name: "pastShadow", reads: ["hp"], before: 10, after: 20 },
      { name: "pastShadowByKey", reads: ["hp"], before: 10, after: 20 },
      { name: "pastShadowRaw", reads: ["hp"], before: 10, after: 20 },
      { name: "missingName", reads: ["later"], before: null, after: 7 },
      { name: "missingField", reads: ["later"], before: null, after: 7 },
      { name: "calledVariable", reads: ["pick"], before: 5, after: 6 },
      { name: "field", reads: ["bag"], before: 3, after: 8 },
      { name: "library", reads: ["hp", "math"], before: 10, after: 99 },
    ];
    for (const { name, reads, before } of readers) {
      expect(story.perform({ op: "callTracked", name, args: [], as: name.toLowerCase() }), name).toMatchObject({
        ok: true,
        values: [{ kind: "value", value: before }],
        reads: { globals: reads },
      });
    }
    story.perform({ op: "takeChanges", as: "before" });
    story.perform({ op: "callTracked", name: "assign", args: [], as: "assign" });
    expect(story.perform({ op: "takeChanges", as: "assigned" })).toMatchObject({
      globals: ["bag", "hp", "later", "math", "pick"],
    });
    for (const { name, reads, after } of readers) {
      expect(story.perform({ op: "callTracked", name, args: [], as: `${name.toLowerCase()}-again` }), name).toMatchObject({
        ok: true,
        values: [{ kind: "value", value: after }],
        reads: { globals: reads },
      });
    }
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
