import { afterAll, describe, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { check, compilerOf, edit, extended, inFunction, lines, MAIN, missing, OTHER, place, textOf, undeclaredIn } from "./undeclaredPropertyReports";
import { coded, reportText } from "../reportText";

const LIMIT = 240_000;

const DEFINITIONS = lines(
  "define character.hero {",
  '  name = "Hero"',
  '  declare mood = "calm"',
  "}",
  "",
  "define item {",
  "  sharpness = 1",
  "  store uses = 3",
  "  grip {",
  "    length = 2",
  "  }",
  "  init(sharpness)",
  "    self.sharpness = sharpness",
  "    self.owner = 1",
  "  end",
  "  swing()",
  "    return self.sharpness",
  "  end",
  "}",
  "",
  "define item.sword {",
  "  sharpness = 5",
  '  declare rune = "fire"',
  "}",
  "",
  "define item.katana as sword {",
  "  sharpness = 9",
  "}",
);

afterAll(disposeAnalyses);

const sharpnes = missing("sharpnes", "item", "`sharpness`");

const found = (...body: string[]) => check(DEFINITIONS + inFunction(...body));

describe("a local that holds a definition", { timeout: LIMIT }, () => {
  test("is checked where the script reads and writes it, on the name alone", async () => {
    const text = lines(
      "define character.hero {",
      '  declare mood = "calm"',
      "}",
      "define item {",
      "  sharpness = 1",
      "}",
      "scene start",
      "  & local h = character.hero",
      "  & print(h.moood)",
      "  & h.temper = 1",
      "  & local sword = new item()",
      "  & print(sword.sharpnes)",
      "  & sword.weight = 2",
      "end",
    );
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    expect(undeclaredIn(program).map((diagnostic) => ({ range: diagnostic.range, code: diagnostic.code, message: reportText(diagnostic), severity: diagnostic.severity }))).toEqual(
      [
        { line: 8, from: 12, to: 17, code: "undeclared-key-with-match", message: coded("undeclared-key-with-match", { property: "moood", table: "hero", match: "mood" }) },
        { line: 9, from: 6, to: 12, code: "undeclared-property", message: coded("undeclared-property", { property: "temper", owner: "character `hero`" }) },
        { line: 11, from: 16, to: 24, code: "undeclared-key-with-match", message: coded("undeclared-key-with-match", { property: "sharpnes", table: "item", match: "sharpness" }) },
        { line: 12, from: 10, to: 16, code: "undeclared-property", message: coded("undeclared-property", { property: "weight", owner: "item" }) },
      ].map(({ line, from, to, code, message }) => ({
        range: { start: { line, character: from }, end: { line, character: to } },
        code,
        message,
        severity: 2,
      })),
    );
  });

  test("is checked in every nested scope, and in a function that captures it", async () => {
    expect(
      await found(
        "local h = character.hero",
        "local sword = new item()",
        "if key then",
        "  while key do print(h.moood, sword.sharpnes) end",
        "end",
        "local function inner() sword.weight = h.temper end",
      ),
    ).toEqual([
      missing("moood", "hero", "`mood`"),
      missing("sharpnes", "item", "`sharpness`"),
      extended("weight", "item"),
      missing("temper", "hero"),
    ]);
  });

  test("is not checked by what an outer local of its name holds", async () => {
    for (const value of ["character.hero", "new item()"]) {
      expect(await found(`local h = ${value}`, "do", "  local h = key", "  print(h.moood)", "  h.weight = 1", "end")).toEqual([]);
      expect(await found(`local h = ${value}`, "local function inner(h) print(h.moood) end", "for h = 1, 2 do print(h) end")).toEqual([]);
      expect(await found(`local h = ${value}`, "do", "  local h = {}", "  h.moood = 1", "end", "h.moood = 1")).toHaveLength(1);
    }
  });
});

describe("what `new` makes", { timeout: LIMIT }, () => {
  test("has the properties and methods its kind declares, at every level", async () => {
    expect(
      await found(
        "local sword = new item(3)",
        "print(sword.sharpness, sword.uses, sword.grip.length, sword:swing())",
        "sword.sharpness = 2",
        "sword.uses -= 1",
        "sword.grip = { size = 1 }",
      ),
    ).toEqual([]);
    expect(await found("local sword = new item()", "print(sword.grip.lenght)", "sword:swng()", "print(sword.length)")).toEqual([
      missing("lenght", "item", "`length`"),
      missing("swng", "item", "`swing`"),
      missing("length", "item", "`grip.length`"),
    ]);
  });

  test("has the properties of the definition it names, its parents' included", async () => {
    expect(await found("local a = new item.sword()", "local b = new item.katana()", "print(a.rune, a.sharpness, b.rune, b.uses, b:swing())")).toEqual([]);
    expect(await found("local a = new item.sword()", "local b = new item.katana()", "print(a.runne)", "b.weight = 1", "print((new item()).rune)")).toEqual([
      missing("runne", "sword", "`rune`"),
      extended("weight", "item `katana`"),
      missing("rune", "item"),
    ]);
  });

  test("lacks a property only its `init` writes, as the kind does not declare it", async () => {
    expect(await found("local sword = new item()", "print(sword.owner)")).toEqual([missing("owner", "item")]);
  });

  test("follows an `override` of its kind, an open level and a recursive kind", async () => {
    const read = inFunction("local sword = new item()", "print(sword.weight)");
    expect(await check(DEFINITIONS + read)).toEqual([missing("weight", "item")]);
    expect(await check(`${DEFINITIONS}override item {\n  declare weight = 1\n}\n${read}`)).toEqual([]);
    const open = lines("define bag {", "  ...", "  size = 1", "}", "define tree {", '  ["$recursive"] = true', "  one = 1", "}");
    expect(await check(open + inFunction("local bag = new bag()", "local oak = new tree()", "print(bag.any, oak.zzqx.zzqy)"))).toEqual([]);
  });

  test("is known through a local that holds the kind or a definition of it", async () => {
    expect(await found("local T = item", "local S = item.sword", "local a, b = new T(), new S()", "print(a.sharpnes, b.runne)", "print(a.uses, b.rune)")).toEqual([
      missing("sharpnes", "item", "`sharpness`"),
      missing("runne", "sword", "`rune`"),
    ]);
  });

  test("is any value when the name it is made from is not the kind's", async () => {
    expect(await found("local item = key", "local sword = new item()", "print(sword.sharpnes)")).toEqual([]);
    expect(await check(DEFINITIONS + lines("function probe(item)", "  local sword = new item()", "  print(sword.sharpnes)", "  local other = new item.sword()", "  print(other.runne)", "end"))).toEqual([]);
    expect(await check(DEFINITIONS + lines("scene start(item)", "  & local sword = new item()", "  Hello {sword.sharpnes} {(new item()).sharpnes}.", "end"))).toEqual([]);
    expect(await check(DEFINITIONS + inFunction("local sword = new item()", "print(sword.sharpnes)"), { [OTHER]: "store item = 1\n" })).toEqual([]);
    expect(await found("local base = {}", "local sword = new base()", "print(sword.sharpnes)", "local other = new nowhere()", "print(other.zzqx)")).toEqual([]);
  });

  test("is any value in a name that is not a local, which other code can write", async () => {
    const held = lines("store held = new item()", "store box = { sword = new item() }", "store kind = item");
    const change = lines("function change()", "  held = { weight = 1 }", "  box.sword = held", "  kind = {}", "end");
    const reads = ["print(held.weight, box.sword.weight, (new kind()).weight)", "held.weight = 1", "local own = held", "print(own.weight)"];
    expect(await check(DEFINITIONS + held + change + inFunction(...reads))).toEqual([]);
    expect(await check(DEFINITIONS + held + inFunction(...reads), { [OTHER]: change })).toEqual([]);
    expect(await check(DEFINITIONS + held + change + lines("scene start", "  & held = new item()", "  & change()", "  & print(held.weight)", "end"))).toEqual([]);
  });

  test("is checked in a call in a scene's text, unless a parameter or a local has the kind's name", async () => {
    const text = (header: string, ...body: string[]) => check(DEFINITIONS + lines(`scene start${header}`, ...body, "  Hello {tostring(new item().sharpnes)}.", "end"));
    expect(await text("")).toEqual([missing("sharpnes", "item", "`sharpness`")]);
    expect(await text("(item)")).toEqual([]);
    expect(await text("", "  & local item = {}")).toEqual([]);
  });

  test("is checked in a definition's methods", async () => {
    const method = lines("define smith {", "  forge()", "    local sword = new item()", "    return sword.sharpnes", "  end", "}");
    expect(await check(DEFINITIONS + method)).toEqual([missing("sharpnes", "item", "`sharpness`")]);
  });

  test("adds no warning of its own to a script that is checked as `strict`", async () => {
    const text = lines("---", "typecheck: strict", "---") + DEFINITIONS + inFunction("local T = {}", "local a = new T()", "local b = new item(1, key)", "local n: number = b.sharpness", "print(a.x, b.sharpness, n)");
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    expect((program.diagnostics?.[MAIN] ?? []).filter(({ origin }) => origin === "types")).toEqual([]);
  });
});

describe("a value that can be one of several kinds", { timeout: LIMIT }, () => {
  const TOOL = lines("define tool {", "  weight = 1", "}", "define item.axe {", "  sharpness = 2", "  declare edge = 1", "}");
  const kinds = (...body: string[]) => check(DEFINITIONS + TOOL + inFunction(...body));

  test("has the properties of each kind `new` can make it from", async () => {
    const uses = ["local made = new T()", "print(made.weight, made.uses)"];
    expect(await kinds("local T = item", "if key then T = tool end", ...uses)).toEqual([]);
    expect(await kinds("local T = key and item or tool", ...uses)).toEqual([]);
    expect(await kinds("local T = if key then item else tool", ...uses)).toEqual([]);
    expect(await kinds("local T = ({ item, tool })[1]", ...uses)).toEqual([]);
    expect(await kinds("for _, T in { item, tool } do", ...uses.map((line) => `  ${line}`), "end")).toEqual([]);
  });

  test("is checked in the values `new` is given", async () => {
    expect(await kinds("local T = item", "local made = new T(item.sword.sharpnes, new item().sharpnes)", "print(made.sharpnes)")).toEqual([missing("sharpnes", "sword", "`sharpness`"), sharpnes, sharpnes]);
  });

  test("has the properties of each kind a list is given", async () => {
    expect(await kinds("local list = { new item() }", "list[2] = new tool()", "list[1] = nil", "print(list[2].weight, list[2].zzqx)")).toEqual([missing("zzqx", "item")]);
    expect(await kinds("local list = { new item() }", "table.insert(list, new tool())", "for _, made in list do print(made.weight) end")).toEqual([]);
    expect(await kinds("local list = { item.sword }", "table.insert(list, item.axe)", "print(list[2].edge)")).toEqual([]);
    expect(await kinds("local list = { new item() }", "table.insert(list, new tool())", "print(list[1].zzqx)")).toEqual([missing("zzqx", "item")]);
  });

  test("is any value when a function with several returns gives it", async () => {
    const more = lines("store held = new item()", "define bag {", "  ...", "  size = 1", "}");
    const given: [string, string][] = [
      ["new item()", "held"],
      ["new item()", "flag"],
      ["new item()", "new bag()"],
      ["new item()", "new tool()"],
      ["new item()", "new item.axe()"],
      ["new item()", "nil"],
      ["item.sword", "held"],
      ["item.sword", "flag"],
      ["item.sword", "bag.small"],
      ["item.sword", "tool.saw"],
      ["item.sword", "item.axe"],
    ];
    const kindsOf = lines("define bag.small {", "  size = 2", "}", "define tool.saw {", "  weight = 2", "}");
    for (const [one, other] of given) {
      for (const [first, second] of [[one, other], [other, one]]) {
        const body = [`  if flag then return ${first} end`, `  return ${second}`, "end"];
        const uses = (call: string) => [`local made = ${call}`, "print(made.edge, made.zzqx)"];
        const outside = lines("function pick(flag)", ...body) + inFunction(...uses("pick(key)"));
        const inScene = lines("scene start", "  & local key = 1", `  & local function pick(flag) if flag then return ${first} end; return ${second} end`, ...uses("pick(key)").map((line) => `  & ${line}`), "  Text {made.edge} {made.zzqx}.", "end");
        expect([first, second, await check(DEFINITIONS + TOOL + more + kindsOf + outside + inScene)]).toEqual([first, second, []]);
      }
    }
  });

  test("is followed out of a function with one return that gives a value", async () => {
    const weight = missing("weight", "item");
    expect(await kinds("local function make()", "  local function other()", "    if key then return 1 end", "    return 2", "  end", "  return new item()", "end", "print(make().weight)")).toEqual([weight]);
    expect(await kinds("local function make()", "  if key then return end", "  local made = new item()", "  made.weight = 1", "  return made", "end")).toEqual([extended("weight", "item")]);
    expect(await kinds("local function pick() return if key then item.sword else item.axe end", "print(pick().edge, pick().rune)")).toEqual([]);
    expect(await kinds("local function make()", "  if key then return new item().weight end", "  local made = new item()", "  return made.weight", "end")).toEqual([weight, weight]);
  });

  test("is any value when a function gives something out of a list, a call or a property", async () => {
    const mixed = ["  local all = { new item() }", "  all[2] = new tool()"];
    const inserted = ["  local all = { new item() }", "  table.insert(all, new tool())"];
    const given: [string[], string, string][] = [
      [mixed, "all[2]", "make().weight"],
      [mixed, "all", "make()[2].weight"],
      [inserted, "all[2]", "make().weight"],
      [inserted, "all", "make()[2].weight"],
      [["  local it = new item()"], "it.grip", "make().weight"],
      [[...mixed, "  local one = new item()", "  one = all[2]"], "one", "make().weight"],
      [[...mixed, "  local function other() return all[2] end"], "other()", "make().weight"],
    ];
    for (const [body, value, read] of given)
      expect([value, await check(DEFINITIONS + TOOL + lines("function make()", ...body, `  return ${value}`, "end") + inFunction(`print(${read})`))]).toEqual([value, []]);
  });

  test("is any value when a function gives a property of a definition", async () => {
    const pack = lines("define pack.starter {", "  items = { 1 }", "}");
    const change = "  item.sword.grip = new tool()";
    const given: [string[], string][] = [
      [["function make()", change, "  return item.sword.grip", "end"], "make().weight"],
      [["function make()", change, "  local grip = item.sword.grip", "  return grip", "end"], "make().weight"],
      [["function change()", change, "end", "function make()", "  return item.sword.grip", "end"], "make().weight"],
      [["function make()", "  pack.starter.items[2] = new tool()", "  return pack.starter.items", "end"], "make()[2].weight"],
      [["function make()", "  table.insert(pack.starter.items, new tool())", "  return pack.starter.items", "end"], "make()[2].weight"],
    ];
    for (const [functions, read] of given)
      expect([functions, await check(DEFINITIONS + TOOL + pack + lines(...functions) + inFunction(`print(${read})`))]).toEqual([functions, []]);
  });

  test("is followed from a function whose one return gives what `new` makes, a definition or a local that holds one", async () => {
    const weight = missing("weight", "item");
    const from = (...body: string[]) => check(DEFINITIONS + TOOL + lines("function make()", ...body, "end") + inFunction("print(make().weight)"));
    expect(await from("  return new item()")).toEqual([weight]);
    expect(await from("  return item.sword")).toEqual([missing("weight", "sword")]);
    expect(await from("  local sword = new item()", "  sword.uses = 2", "  return sword")).toEqual([weight]);
  });

  test("is not changed by a function that returns two kinds and is not called", async () => {
    const make = lines("function make(flag)", "  if flag then return new item() end", "  return new tool()", "end");
    expect(await check(DEFINITIONS + TOOL + make + inFunction("local list = { new item() }", "print(list[1].weight)"))).toEqual([missing("weight", "item")]);
  });

  test("hides nothing in another function than the one that gives a list the other kind", async () => {
    const fill = lines("store extra = 1", "function fill()", "  local list = { new item() }", "  list[2] = extra", "  print(list[1].weight)", "end");
    expect(await check(DEFINITIONS + TOOL + fill + inFunction("local list = { new item() }", "print(list[1].weight)"))).toEqual([missing("weight", "item")]);
  });

  test("changes nothing for a local that only holds definitions and what `new` makes", async () => {
    const weight = missing("weight", "item");
    const list = ["local list = { new item() }", "list[2] = new tool()", "list[3] = key"];
    expect(await kinds(...list, "local sword = new item(1)", "print(sword.weight, (new item()).weight, list[1].weight)")).toEqual([weight, weight]);
    expect(await kinds(...list, "local a, b = item, key and new item() or new item()", "local c = new a()", "c = b", "c.weight = 1", "print(b.weight)")).toEqual([extended("weight", "item"), weight]);
    const rune = missing("runne", "sword", "`rune`");
    expect(await kinds("local list = { item.sword }", "list[2] = tonumber(key) :: any", "local kind = item", "local sword = kind.sword", "print(sword.runne, item.sword.runne)")).toEqual([rune, rune]);
    const others = lines("store extra = 1", "function fill()", "  local list = { new item() }", "  list[2] = extra", "end", "function make(flag)", "  if flag then return new item() end", "  return new tool()", "end");
    expect(await check(DEFINITIONS + TOOL + others + inFunction("local sword = new item()", "print(sword.weight)", "local other = make(key)", "print(other.weight)"))).toEqual([weight]);
  });

  test("is any of them in a local that is also given what a list or a function holds", async () => {
    const list = ["local list = { new item() }", "list[2] = new tool()"];
    expect(await kinds(...list, "local made = new item()", "made = list[2]", "print(made.weight)")).toEqual([]);
    expect(await kinds(...list, "local made", "made = list[2]", "local other = made", "print(other.weight)")).toEqual([]);
    expect(await kinds(...list, "for _, made in list do", "  local own = made", "  print(own.weight)", "end")).toEqual([]);
    expect(await kinds("local function make()", "  if key then return 1, new item() end", "  return 1, new tool()", "end", "local n, made = make()", "print(made.weight)")).toEqual([]);
  });
});

describe("a value a script moves, as Luau follows it", { timeout: LIMIT }, () => {
  test("is what the last assignment before it gave", async () => {
    expect(await found("local h = character.hero", "h = key", "print(h.moood)")).toEqual([]);
    expect(await found("local h = new item()", "h = {}", "print(h.sharpnes)")).toEqual([]);
    expect(await found("local h = new item()", "h = new item.sword()", "print(h.rune, h.sharpnes)")).toEqual([missing("sharpnes", "sword", "`sharpness`")]);
    expect(await found("local h = character.hero", "h = new item()", "print(h.uses, h.mood)")).toEqual([missing("mood", "item")]);
  });

  test("keeps the first value when a nested function assigns another", async () => {
    expect(await found("local h = character.hero", "local function change() h = new item() end", "change()", "print(h.moood)")).toEqual([missing("moood", "hero", "`mood`")]);
  });

  test("is followed from a local declared without a value", async () => {
    expect(await found("local h", "h = character.hero", "print(h.moood)", "h = new item()", "print(h.sharpnes)")).toEqual([
      missing("moood", "hero", "`mood`"),
      missing("sharpnes", "item", "`sharpness`"),
    ]);
  });

  test("is not known in a parameter, and is in a result, a table's field and a loop's variable", async () => {
    expect(await found("local function show(h) print(h.moood, h.sharpnes) end", "show(character.hero)", "show(new item())")).toEqual([]);
    expect(await found("local function make() return new item() end", "print(make().sharpnes)")).toEqual([missing("sharpnes", "item", "`sharpness`")]);
    expect(await check(DEFINITIONS + lines("function make()", "  return new item()", "end") + inFunction("print(make().sharpnes)"))).toEqual([missing("sharpnes", "item", "`sharpness`")]);
    expect(await found("local box = { sword = new item(), hero = character.hero }", "print(box.sword.sharpnes, box.hero.moood)")).toEqual([
      missing("sharpnes", "item", "`sharpness`"),
      missing("moood", "hero", "`mood`"),
    ]);
    expect(await found("for _, sword in { new item() } do print(sword.sharpnes) end")).toEqual([missing("sharpnes", "item", "`sharpness`")]);
  });
});

describe("a local read in a scene's text", { timeout: LIMIT }, () => {
  const scene = (...body: string[]) => check(DEFINITIONS + lines("scene start", ...body.map((line) => `  ${line}`), "end"));

  test("is checked on the name alone, on its own line", async () => {
    const text = DEFINITIONS + lines("scene start", "  & local sword = new item()", "  The story goes on.", "", "  Your sword, {sword.sharpnes}, {sword.uses}.", "end");
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const line = text.split("\n").findIndex((written) => written.includes("Your sword"));
    expect(undeclaredIn(program).map(({ range }) => range)).toEqual([{ start: { line, character: 21 }, end: { line, character: 29 } }]);
  });

  test("is checked in an action, a dialogue, a choice and a call", async () => {
    expect(
      await scene(
        "& local h = character.hero",
        "& local sword = new item.sword()",
        "It is {h.moood}, {h.mood}.",
        "HERO: It is {sword.runne}.",
        "{tostring(sword.sharpnes)} {sword:swng()} {sword.grip.lenght}",
        "choose",
        "  * Buy for {sword.prise}",
        "    You have {sword.usess} uses.",
        "then",
        "  It is {sword.grips}.",
        "end",
      ),
    ).toEqual([
      missing("moood", "hero", "`mood`"),
      missing("runne", "sword", "`rune`"),
      missing("sharpnes", "sword", "`sharpness`"),
      missing("swng", "sword", "`swing`"),
      missing("lenght", "sword", "`length`"),
      missing("prise", "sword"),
      missing("usess", "sword", "`uses`"),
      missing("grips", "sword", "`grip`"),
    ]);
  });

  test("is checked by what the local holds there", async () => {
    expect(await scene("& local sword = new item()", "{sword.sharpnes}", "& sword = {}", "{sword.sharpnes}", "& sword = character.hero", "{sword.sharpness}")).toEqual([sharpnes, missing("sharpness", "hero")]);
    expect(await scene("{sword.sharpnes}", "& local sword = new item()", "Hello.")).toEqual([]);
    expect(await scene("& local n = 1", "& local sword = new item()", "if n == 1 then", "  & local sword = {}", "  {sword.sharpnes}", "else", "  {sword.sharpnes}", "end", "{sword.sharpnes}")).toEqual([sharpnes, sharpnes]);
    expect(await scene("& local n = 1", "if n == 1 then", "  & local sword = new item()", "  {sword.sharpnes}", "elseif n == 2 then", "  {sword.sharpnes}", "end", "{sword.sharpnes}")).toEqual([sharpnes]);
    expect(await scene("for _, sword in { new item() } do", "  {sword.sharpnes}", "end", "{sword.sharpnes}")).toEqual([sharpnes]);
  });

  test("is not checked in a branch, in another scene, or by a parameter", async () => {
    expect(await scene("& local sword = new item()", "Hello.", "branch inner", "  {sword.sharpnes}", "end")).toEqual([]);
    expect(await check(DEFINITIONS + lines("scene start(sword)", "  & local other = new item()", "  {sword.sharpnes} {other.sharpnes}", "end"))).toEqual([sharpnes]);
    expect(await check(DEFINITIONS + lines("scene start", "  & local sword = new item()", "  Hello.", "end", "scene other", "  & local n = item.sword", "  {sword.sharpnes}", "end"))).toEqual([]);
  });

  test("is any value after a choice that assigns it, and is checked in that choice", async () => {
    const start = ["& local sword = new item()", "choose"];
    const change = ["  * Take {sword.sharpnes}", "    & sword = character.hero", "    You see {sword.mood}, {sword.sharpnes}."];
    const inChoice = [sharpnes, missing("sharpnes", "hero")];
    const after = ["  * Leave {sword.sharpnes}", "    & print(sword.sharpnes)", "    With {sword.sharpnes}."];
    expect(await scene(...start, ...after, ...change, "then", "  Then {sword.sharpnes}.", "end", "So {sword.sharpnes}.")).toEqual([sharpnes, sharpnes, sharpnes, ...inChoice]);
    expect(await scene(...start, ...change, ...after, "end", "& print(sword.sharpnes)", "So {sword.sharpnes}.")).toEqual(inChoice);
    expect(await scene(...start, ...change, ...after, "end", "& sword = new item()", "So {sword.sharpnes}.")).toEqual([...inChoice, sharpnes]);
  });

  test("is any value after a choice that declares it, or assigns it in a block or a choice of its own", async () => {
    const start = ["& local sword = new item()", "& local n = 1"];
    expect(await scene(...start, "choose", "  * One", "    if n == 1 then", "      & sword = {}", "    end", "  * Two", "    {sword.sharpnes}", "end", "{sword.sharpnes}")).toEqual([]);
    const inner = ["  choose", "    * One", "      choose", "        * Inner", "          & sword = {}", "        * Other {sword.sharpnes}", "      end", "    * Two {sword.sharpnes}", "  end"];
    expect(await scene(...start, "if n == 1 then", ...inner, "  {sword.sharpnes}", "else", "  {sword.sharpnes}", "end")).toEqual([sharpnes]);
    expect(await scene("& local sword = new item()", "choose", "  * One", "    & local sword = {}", "    & sword = {}", "    {sword.sharpnes}", "  * Two", "end")).toEqual([]);
    expect(await scene("& local sword = {}", "choose", "  * One", "    & local sword = new item()", "    {sword.sharpnes}", "  * Two", "    {sword.weight}", "end", "{sword.weight}")).toEqual([sharpnes]);
  });

  test.each([
    ["a do", ["do"], ["end"]],
    ["an if", ["if n == 1 then"], ["end"]],
    ["a for", ["for i = 1, 2 do"], ["end"]],
  ])("is any value after an option in %s that assigns it, and is checked in that option", async (_, open, close) => {
    const start = ["& local sword = new item()", "& local n = 1", "choose"];
    const indented = (by: string, ...body: string[]) => body.map((line) => by + line);
    const change = ["* Take {sword.sharpnes}", "  & sword = character.hero", "  You see {sword.mood}, {sword.sharpnes}."];
    const leave = ["* Leave", "  You leave with {sword.sharpness}."];
    const inOption = [sharpnes, missing("sharpnes", "hero")];
    const inBlock = [...indented("  ", ...open), ...indented("      ", ...change), ...indented("  ", ...close)];
    expect(await scene(...start, ...inBlock, ...indented("  ", ...leave), "end", "So {sword.sharpness}.")).toEqual(inOption);
    expect(await scene(...start, ...indented("  ", ...open), ...indented("      ", ...change, ...leave), ...indented("  ", ...close), "end")).toEqual(inOption);
    expect(await scene(...start, ...indented("  ", ...change), "  if sword.sharpness > 0 then", "    * Leave", "  end", "end")).toEqual(inOption);
  });

  test("is any value when a function outside the scene returns it", async () => {
    const make = lines("function make()", "  return new item()", "end");
    expect(await check(DEFINITIONS + make + lines("scene start", "  & local sword = make()", "  & print(sword.sharpnes)", "  Hello {sword.sharpnes}.", "end"))).toEqual([]);
  });

  test("is checked once, with a definition's own path beside it", async () => {
    expect(await scene("& local sword = new item()", "{sword.sharpnes .. item.sword.runne} {item.sword.runne}")).toEqual([
      sharpnes,
      missing("runne", "sword", "`rune`"),
      missing("runne", "sword", "`rune`"),
    ]);
    expect(await scene("& local item = {}", "{item.sword.runne}")).toEqual([]);
  });

  test("is checked in a scene that assigns a store with an annotation", async () => {
    const store = lines("store gold: number = 1", "store held: any = new item()", "function pay()", "  gold = 2", "  local sword = new item()", "  print(sword.sharpnes, held.sharpnes)", "end");
    const start = lines("scene start", "  & local sword = new item()", "  & gold = 3", "  & held = sword", "  {sword.sharpnes} {held.sharpnes}", "  & print(sword.sharpnes)", "end");
    expect(await check(DEFINITIONS + store + start)).toEqual([sharpnes, sharpnes, sharpnes]);
  });

  test("is one type warning, beside those of the line's other mistakes in a `strict` script", async () => {
    for (const [mode, reported] of [
      ["nonstrict", ["sharpnes"]],
      ["strict", ["n.x", "(nil).x", "sharpnes"]],
    ] as const) {
      const text = lines("---", `typecheck: ${mode}`, "---") + DEFINITIONS + lines("scene start", "  & local sword = new item()", "  & local n = 1", "  {n.x} {sword.sharpnes + {}} {(nil).x}", "end");
      const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
      expect((program.diagnostics?.[MAIN] ?? []).filter(({ origin }) => origin === "types").map((diagnostic) => place(text, diagnostic).split(/ (?:undeclared-key|UnknownProperty)/)[0])).toEqual(reported);
    }
  });

  test("follows edits as a cold compile does", async () => {
    const compiler = compilerOf({ [MAIN]: DEFINITIONS + lines("scene start", "  & local sword = new item()", "  One.", "  {sword.sharpnes}", "  Two.", "end") });
    const checks = newTypeChecks();
    const steps: [find: string, replacement: string, expected: string[]][] = [
      ["One.", "One, and", [sharpnes]],
      ["  One, and\n", "  One, and\n  more.\n\n", [sharpnes]],
      ["{sword.sharpnes}", "{sword.sharpness}", []],
      ["{sword.sharpness}", "{sword.sharpnes}", [sharpnes]],
      ["  more.\n", "  & sword = {}\n", []],
      ["  & sword = {}\n", "", [sharpnes]],
      ["Two.", "Two. {sword.sharpnes}", [sharpnes, sharpnes]],
      ["  One, and\n", "  choose\n    * One\n      & sword = {}\n    * Two\n  end\n", []],
      ["& sword = {}", "& print(1)", [sharpnes, sharpnes]],
      ["& print(1)", "& sword = {}", []],
      ["  sharpness = 1\n", "  sharpness = 1\n  sharpnes = 1\n", []],
    ];
    for (const [find, replacement, expected] of steps) {
      edit(compiler, MAIN, find, replacement);
      const { program } = await compileTyped(compiler, MAIN, checks);
      const text = textOf(compiler, MAIN);
      const found = undeclaredIn(program);
      expect(found.map((diagnostic) => place(text, diagnostic))).toEqual(expected);
      const cold = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
      expect(found).toEqual(undeclaredIn(cold.program));
    }
  });
});

describe("an edit", { timeout: LIMIT }, () => {
  test("gives the warnings a cold compile gives", async () => {
    const files: Record<string, string> = {
      [MAIN]: lines(
        "scene start",
        "  & local h = character.hero",
        "  & local sword = new item()",
        "  & print(h.moood)",
        "  & print(sword.sharpnes)",
        "end",
        "scene other",
        "  & print(1)",
        "end",
      ),
      [OTHER]: DEFINITIONS,
    };
    const compiler = compilerOf(files);
    const checks = newTypeChecks();
    const step = async () => {
      const { program } = await compileTyped(compiler, MAIN, checks);
      const text = textOf(compiler, MAIN);
      const warm = undeclaredIn(program).map((diagnostic) => place(text, diagnostic));
      expect(warm).toEqual(await check(text, { [OTHER]: textOf(compiler, OTHER) }, newTypeChecks()));
      return warm;
    };
    const moood = missing("moood", "hero", "`mood`");
      expect(await step()).toEqual([moood, sharpnes]);

    edit(compiler, MAIN, "  & print(h.moood)", "  & h = {}\n  & sword = {}\n  & print(h.moood)");
    expect(await step()).toEqual([]);
    edit(compiler, MAIN, "  & sword = {}\n", "");
    expect(await step()).toEqual([sharpnes]);
    edit(compiler, MAIN, "  & h = {}\n", "");
    expect(await step()).toEqual([moood, sharpnes]);

    edit(compiler, MAIN, "new item()", "new item.sword()");
    expect(await step()).toEqual([moood, missing("sharpnes", "sword", "`sharpness`")]);
    edit(compiler, MAIN, "new item.sword()", "new item()");
    expect(await step()).toEqual([moood, sharpnes]);

    edit(compiler, OTHER, "  sharpness = 1\n", "  sharpness = 1\n  sharpnes = 1\n");
    expect(await step()).toEqual([moood]);
    edit(compiler, OTHER, "  sharpnes = 1\n", "");
    expect(await step()).toEqual([moood, sharpnes]);

    edit(compiler, OTHER, "define item {", "define tool {");
    expect(await step()).toEqual([moood]);
    edit(compiler, MAIN, "new item()", "new tool()");
    expect(await step()).toEqual([moood, missing("sharpnes", "tool", "`sharpness`")]);
  });
});
