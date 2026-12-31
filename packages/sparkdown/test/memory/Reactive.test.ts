import { describe, expect, test } from "vitest";
import type { ArgumentStep } from "../corpus/caseFormat";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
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

const LEFT = lines(
  "function leave()",
  "  local gone = { coins = 3 }",
  "  gone.coins = 4",
  "end",
  "",
  "function coinsOf(t)",
  "  return t.coins",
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

const CONTENTS = lines(
  "store items = { 10, 20, 30 }",
  "",
  "function byIndex(t) return t[1] end",
  "function byMissingIndex(t) return t.none end",
  "function byLength(t) return #t end",
  "function byRawlen(t) return rawlen(t) end",
  "function byRawget(t) return rawget(t, 1) end",
  "function byLoop(t)",
  "  local sum = 0",
  "  for _, v in t do sum = sum + v end",
  "  return sum",
  "end",
  "function byPairs(t)",
  "  local sum = 0",
  "  for _, v in pairs(t) do sum = sum + v end",
  "  return sum",
  "end",
  "function byIpairs(t)",
  "  local sum = 0",
  "  for _, v in ipairs(t) do sum = sum + v end",
  "  return sum",
  "end",
  "function byNext(t) return next(t) end",
  "function byNextLoop(t)",
  "  local sum = 0",
  "  for _, v in next, t do sum = sum + v end",
  "  return sum",
  "end",
  "function byConcat(t) return table.concat(t, ',') end",
  "function byFind(t) return table.find(t, 20) end",
  "function byUnpack(t) return select('#', table.unpack(t)) end",
  "function byGlobalUnpack(t) return select('#', unpack(t)) end",
  "function byClone(t) return #table.clone(t) end",
  "function byMove(t) return #table.move(t, 1, 3, 1, {}) end",
  "function byMaxn(t) return table.maxn(t) end",
  "function byGetn(t) return table.getn(t) end",
  "function byForeach(t) return table.foreach(t, function(_, v) return v end) end",
  "function byForeachi(t) return table.foreachi(t, function(_, v) return v end) end",
  "function byIsfrozen(t) return table.isfrozen(t) end",
  "function byMetatable(t) return getmetatable(t) == nil end",
  "function byMethod(t) return t:len() end",
  "function byUnion(t) return #({ 1 }):union(t) end",
  "function bySortby(t)",
  "  t.n = 1",
  "  return #({ t }):sortby('n')",
  "end",
  "function byGsub(t) return (string.gsub('n', '%a', t)) end",
  "",
  "function byType(t) return type(t) end",
  "function byNil(t) return t == nil end",
  "function byHolding(t) return #{ t } end",
  "function byInsert(t) table.insert(t, 40) end",
  "",
  "scene start",
  "  done",
  "end",
);

const CHAIN = lines(
  "store base = { hp = 5 }",
  "store meta = { }",
  "store hero = { name = 'Ada' }",
  "",
  "function link()",
  "  meta.__index = base",
  "  setmetatable(hero, meta)",
  "end",
  "function inherited(t) return t.hp end",
  "function matched(t) return (string.gsub('hp', '%a+', t)) end",
  "function matchedOwn(t) return (string.gsub('name', '%a+', t)) end",
  "function own(t) return t.name end",
  "function baseTable() return base end",
  "function metaTable() return meta end",
  "function heroTable() return hero end",
  "",
  "scene start",
  "  done",
  "end",
);

const WRITES = lines(
  "store items = { 30, 10, 20 }",
  "",
  "function setIndex(t) t[4] = 40 end",
  "function insert(t) table.insert(t, 50) end",
  "function insertFirst(t) table.insert(t, 1, 5) end",
  "function remove(t) return table.remove(t) end",
  "function sort(t) table.sort(t) end",
  "function move(t) table.move({ 7 }, 1, 1, 1, t) end",
  "function set(t) rawset(t, 1, 8) end",
  "function link(t) setmetatable(t, {}) end",
  "function clear(t) table.clear(t) end",
  "function freeze(t) table.freeze(t) end",
  "",
  "function length(t) return #t end",
  "function raw(t) return rawlen(t) end",
  "function loop(t)",
  "  local n = 0",
  "  for _ in pairs(t) do n = n + 1 end",
  "  return n",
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
      { name: "library", reads: ["hp", "math"], before: 10, after: OVER_TYPESCRIPT_VM ? 99 : 20 },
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

  test("a tracked call lists a table however it reads its contents", (context) => {
    const story = memoryStory(CONTENTS, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const items: ArgumentStep[] = [{ kind: "table", table: "globals-1" }];
    const readers = [
      "byIndex", "byMissingIndex", "byLength", "byRawlen", "byRawget", "byLoop", "byPairs", "byIpairs", "byNext",
      "byNextLoop", "byConcat", "byFind", "byUnpack", "byGlobalUnpack", "byClone", "byMove", "byMaxn", "byGetn",
      "byForeach", "byForeachi", "byIsfrozen", "byMetatable", "byMethod", "byGsub",
      "byUnion", "bySortby",
    ];
    for (const name of readers) {
      expect(story.perform({ op: "callTracked", name, args: items, as: name.toLowerCase() }), name).toMatchObject({
        ok: true,
        reads: { tables: ["globals-1"] },
      });
    }
    for (const name of ["byType", "byNil", "byHolding", "byInsert"]) {
      expect(story.perform({ op: "callTracked", name, args: items, as: name.toLowerCase() }), name).toMatchObject({
        ok: true,
        reads: { globals: [], tables: [] },
      });
    }
  });

  test("a field found through a metatable lists every table the lookup reached", (context) => {
    const story = memoryStory(CHAIN, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "call", name: "link", args: [] });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const tableOf = (name: string): string => {
      const read = story.perform({ op: "callTracked", name: `${name}Table`, args: [], as: name });
      const value = read.ok ? read.values[0] : undefined;
      if (value?.kind !== "table") throw new Error(`${name} is not a table`);
      return value.table;
    };
    const [base, meta, hero] = ["base", "meta", "hero"].map(tableOf);
    const args: ArgumentStep[] = [{ kind: "table", table: hero! }];
    expect(story.perform({ op: "callTracked", name: "inherited", args, as: "inherited" })).toMatchObject({
      ok: true,
      values: [{ kind: "value", value: 5 }],
      reads: { globals: [], tables: [base, meta, hero].sort(), otherTables: 0 },
    });
    expect(story.perform({ op: "callTracked", name: "matched", args, as: "matched" })).toMatchObject({
      ok: true,
      values: [{ kind: "value", value: "5" }],
      reads: { globals: [], tables: [base, meta, hero].sort(), otherTables: 0 },
    });
    for (const name of ["own", "matchedOwn"]) {
      expect(story.perform({ op: "callTracked", name, args, as: name.toLowerCase() }), name).toMatchObject({
        ok: true,
        reads: { globals: [], tables: [hero], otherTables: 0 },
      });
    }
  });

  test("the changed set lists a table however the script writes it, and not when it is only read", (context) => {
    const story = memoryStory(WRITES, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "variables", scope: { kind: "globals" }, as: "globals" });
    const items: ArgumentStep[] = [{ kind: "table", table: "globals-1" }];
    const changedBy = (name: string) => {
      const as = name.toLowerCase();
      expect(story.perform({ op: "callTracked", name, args: items, as }), name).toMatchObject({ ok: true });
      return story.perform({ op: "takeChanges", as: `${as}-changes` });
    };
    for (const name of ["length", "raw", "loop"]) {
      expect(changedBy(name), name).toMatchObject({ globals: [], tables: [], otherTables: 0 });
    }
    for (const name of ["setIndex", "insert", "insertFirst", "remove", "sort", "move", "set", "link", "clear", "freeze"]) {
      expect(changedBy(name), name).toMatchObject({ globals: [], tables: ["globals-1"] });
    }
  });

  test("a table that has left the story is good to write and to pass by the id the changed set gives it", (context) => {
    const story = memoryStory(LEFT, context);
    story.perform({ op: "trackChanges", tracking: "on" });
    story.perform({ op: "call", name: "leave", args: [] });
    expect(story.perform({ op: "takeChanges", as: "left", table: "gone" })).toEqual({
      op: "takeChanges",
      globals: [],
      tables: ["gone"],
      otherTables: 0,
    });
    expect(story.perform({ op: "setEntry", table: "gone", key: "coins", value: 9 })).toMatchObject(
      OVER_TYPESCRIPT_VM ? { ok: false, failure: { kind: "staleTable" } } : { ok: true },
    );
    expect(story.perform({ op: "callTracked", name: "coinsOf", args: [{ kind: "table", table: "gone" }], as: "coins" })).toMatchObject(
      OVER_TYPESCRIPT_VM ? { ok: false, failure: { kind: "staleArgument", index: 0 } } : { ok: true, values: [{ kind: "value", value: 9 }] },
    );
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
