import { afterAll, describe, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { check, compilerOf, edit, extended, inFunction, lines, MAIN, missing, OTHER, place, textOf, undeclaredIn } from "./undeclaredPropertyReports";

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
    expect(undeclaredIn(program).map(({ range, code, message, severity }) => ({ range, code, message, severity }))).toEqual(
      [
        { line: 8, from: 12, to: 17, code: "UnknownProperty", message: "Key `moood` not found in table `hero`. Did you mean `mood`?" },
        { line: 9, from: 6, to: 12, code: "CannotExtendTable", message: "Cannot add property `temper` to character `hero`" },
        { line: 11, from: 16, to: 24, code: "UnknownProperty", message: "Key `sharpnes` not found in table `item`. Did you mean `sharpness`?" },
        { line: 12, from: 10, to: 16, code: "CannotExtendTable", message: "Cannot add property `weight` to item" },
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
  const sharpnes = missing("sharpnes", "item", "`sharpness`");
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

  test("is checked once, with a definition's own path beside it", async () => {
    expect(await scene("& local sword = new item()", "{sword.sharpnes .. item.sword.runne} {item.sword.runne}")).toEqual([
      sharpnes,
      missing("runne", "sword", "`rune`"),
      missing("runne", "sword", "`rune`"),
    ]);
    expect(await scene("& local item = {}", "{item.sword.runne}")).toEqual([]);
  });

  test("adds no other type warning, in either mode", async () => {
    for (const mode of ["nonstrict", "strict"]) {
      const text = lines("---", `typecheck: ${mode}`, "---") + DEFINITIONS + lines("scene start", "  & local sword = new item()", "  & local n = 1", "  {n.x} {sword.sharpnes + {}} {(nil).x}", "end");
      const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
      expect((program.diagnostics?.[MAIN] ?? []).filter(({ origin }) => origin === "types").map(({ code }) => code)).toEqual(["UnknownProperty"]);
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
    const sharpnes = missing("sharpnes", "item", "`sharpness`");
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
