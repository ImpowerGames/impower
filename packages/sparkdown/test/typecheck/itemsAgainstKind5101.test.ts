import { describe, expect, it, vi } from "vitest";
import { inScene, livingSession, reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines, MAIN, OTHER } from "./undeclaredPropertyReports";
import { coded } from "../reportText";
import { unknownProperty, unknownPropertyInTable } from "../missingNames";

vi.setConfig({ testTimeout: 240_000 });

const NUMBER = wrong('"x"', "number", "string");

const inBothModes = async (text: string): Promise<string[]> => {
  const found = await reports(text + SCENE);
  expect(await reports(STRICT + text + SCENE)).toEqual(found);
  return found;
};

const block = (name: string, list: string, items: readonly string[]) => lines(`define ${name} {`, `  ${list} {`, ...items.map((item) => `    ${item}`), "  }", "}");
const table = (name: string, list: string, items: readonly string[]) => lines(`define ${name} {`, `  ${list} = { ${items.join(", ")} }`, "}");
const body = (name: string, ...fields: string[]) => lines(`define ${name} {`, ...fields.map((field) => `  ${field}`), "}");

const inBothForms = async (kind: readonly string[], items: readonly string[]): Promise<string[]> => {
  const found = await inBothModes(table("tool", "b", kind) + table("tool.probe", "b", items));
  expect(await inBothModes(block("tool", "b", kind) + block("tool.probe", "b", items))).toEqual(found);
  return found;
};

describe("an item of a definition's block that also holds names (I-4777)", () => {
  it.each<[string, string[], string[]]>([
    ["beside the kind's name", ["a = 1", "{ c = 1 }"], ["a = 1", '{ c = "x" }']],
    ["before the name", ["{ c = 1 }", "a = 1"], ['{ c = "x" }', "a = 1"]],
    ["with its number", ["a = 1", "{ c = 1 }"], ["a = 1", '[1] = { c = "x" }']],
    ["with a number that the kind does not have", ["a = 1", "{ c = 1 }"], ["a = 1", '[2] = { c = "x" }']],
    ["where the kind has the number", ["a = 1", "[1] = { c = 1 }"], ["a = 1", '{ c = "x" }']],
    ["without the kind's name", ["a = 1", "{ c = 1 }"], ['{ c = "x" }']],
    ["beside a name that only the definition has", ["{ c = 1 }"], ["declare a = 1", '{ c = "x" }']],
    ["as a plain value", ["a = 1", "5"], ["a = 1", '"x"']],
    ["as a plain value with its number", ["a = 1", "5"], ["a = 1", '[1] = "x"']],
    ["as a plain value beside a name that only the definition has", ["5", "6"], ["declare a = 1", '"x"']],
    ["in an item that holds names and items", ["a = 1", "{ n = 1, { c = 1 } }"], ["a = 1", '{ n = 1, { c = "x" } }']],
    ["beside a name that only looks like a number", ['[" "] = "space"', "a = 1", "5"], ["a = 1", '"x"']],
    ["with numbers that are no list", ["[10] = { c = 1 }", "[20] = { c = 2 }"], ['[10] = { c = "x" }']],
  ])("is held to the type of the kind's items: %s", async (_, kind, items) => {
    const isDeclared = items.some((item) => item.startsWith("declare"));
    const found = isDeclared ? await inBothModes(block("tool", "b", kind) + block("tool.probe", "b", items)) : await inBothForms(kind, items);
    expect(found).toEqual([NUMBER]);
  });

  it.each<[string, string[], string[]]>([
    ["of the right type", ["a = 1", "{ c = 1 }"], ["a = 2", "{ c = 2 }", "[2] = { c = 3 }"]],
    ["of the right type as a plain value", ["a = 1", "5"], ["a = 2", "6", "7"]],
    ["of a type that another item of the kind has", ["a = 1", "{ c = 1 }", '{ c = "t" }'], ["a = 1", '{ c = "q" }', "{ c = 2 }"]],
    ["of a plain type that another item of the kind has", ["a = 1", "5", '"t"'], ["a = 1", '"q"', "6"]],
    ["plain where the kind has plain items and tables", ["a = 1", "5", "{ c = 1 }"], ["a = 1", "{ c = 2 }", "6"]],
    ["plain in a list of plain items and tables", ["5", "{ c = 1 }"], ["{ c = 2 }", "6"]],
    ["beside an item with the number 0", ["a = 1", '[0] = "zero"', "5"], ["a = 1", '[0] = "q"', "6"]],
    ["with a written type", ["a = 1", "[1]: number | string = 1"], ["a = 1", '[1] = "x"']],
    ["with a written type in a list", ["[1]: number | string = 1"], ['[1] = "x"']],
  ])("has no report: %s", async (_, kind, items) => {
    expect(await inBothModes(block("tool", "b", kind) + block("tool.probe", "b", items))).toEqual([]);
  });

  it("leaves the value under 0 its own type, written as a number or as text", async () => {
    const kind = block("tool", "b", ['["0"] = 10', '["1"] = "t"', '["2"] = { c = 1 }']);
    expect(await inBothModes(kind + block("tool.probe", "b", ['["0"] = "x"']))).toEqual([NUMBER]);
    expect(await inBothModes(kind + block("tool.probe", "b", ['[0] = "x"', '"q"']))).toEqual([NUMBER]);
    expect(await inBothModes(kind + block("tool.probe", "b", ['["0"] = 11', '["1"] = "q"']))).toEqual([]);
  });

  it.each<[string, string, string[], string[]]>([
    ["numbers with a written type", "b: { [number]: number } = { [0] = 10, [1] = 20 }", ['[1] = "x"'], [NUMBER]],
    ["tables with a written type", "b: { [number]: { c: number } } = { [0] = { c = 1 } }", ['[1] = { c = "x" }'], [NUMBER]],
    ["a name 0 that the definition declares", "b { a = 1, { c = 1 } }", ['declare ["0"] = "zero"', '{ c = "x" }'], []],
    ["a 0 of another type beside items that are tables", 'b { ["0"] = 5, { c = 1 } }', ['["0"] = "x"'], []],
    ["a table under a name 0 that the definition declares", "b { a = 1, { c = 1 } }", ['declare ["0"] = { c = "q" }', "{ c = 2 }"], []],
    ["a written type of 0", 'b { ["0"]: number | string = 1 }', ['["0"] = true'], [wrong("true", "number | string", "boolean")]],
    ["a written type of a table under 0", 'b { ["0"]: { c: number } = { c = 1 } }', ['["0"] = { c = "x" }'], [NUMBER]],
    ["a written type of an item beside 0", 'b { [0] = 5, [1]: string = "t" }', ['[0] = "x"', '[1] = "y"'], [NUMBER]],
    ["an item of another type beside 0", 'b { [0] = { c = 1 }, { c = "t" } }', ['{ c = "q" }', "{ c = 5 }"], []],
  ])("keeps an item and the value under 0 apart: %s", async (_, kind, items, found) => {
    expect(await inBothModes(body("tool", kind) + block("tool.probe", "b", items))).toEqual(found);
  });

  const PARENT = (...items: string[]) => block("tool.parent", "b", items);
  const CHILD = (items: string) => lines("define tool.child as parent {", `  b { ${items} }`, "}");

  it.each<[string, string]>([
    ["declared by an `override` of the kind, as a table", lines("override tool {", '  b { declare ["0"] = { c = "q" } }', "}")],
    ["declared by an `override` of the kind", lines("override tool {", '  b { declare ["0"] = "zero", { c = "x" } }', "}")],
    ["declared by a parent, beside a wrong item", PARENT('declare ["0"] = "zero"') + CHILD('{ c = "x" }')],
    ["declared by a parent, with right values", PARENT('declare ["0"] = "zero"') + CHILD('["0"] = "ok", { c = 2 }')],
    ["declared by a parent with a name that its item has too", PARENT('declare ["0"] = { d = 1 }', '{ declare d = "t" }') + CHILD('{ d = "q" }')],
  ])("says nothing of items beside a value under 0: %s", async (_, own) => {
    expect(await inBothModes(block("tool", "b", ["a = 1", "{ c = 1 }"]) + own)).toEqual([]);
  });

  it("reports a list over names where a parent declares a table under 0", async () => {
    const found = await inBothModes(block("tool", "b", ["a = 1"]) + PARENT('declare ["0"] = { c = 1 }') + CHILD("1, 2"));
    expect(found).toEqual([wrong("{ 1, 2 }", "{ 0: { c: number }, a: number }", "{number}")]);
  });

  it("is held to its type where a call or a store gives the value", async () => {
    const found = await inBothModes(
      lines('store name = "bob"', "store hp = 5", "function text()", '  return "t"', "end") +
        block("tool", "b", ["a = 1", "{ c = 1 }"]) +
        block("tool.good", "b", ["a = 1", "{ c = hp }"]) +
        block("tool.named", "b", ["a = 1", "{ c = name }"]) +
        block("tool.made", "b", ["a = 1", "{ c = text() }"]),
    );
    expect(found).toEqual([wrong("name", "number", "string"), wrong("text()", "number", "string")]);
  });

  it("is held to its type in an `override` and a `replace`", async () => {
    const kind = block("tool", "b", ["a = 1", "{ c = 1 }"]) + block("tool.probe", "b", ["a = 1", "{ c = 2 }"]);
    const amended = (target: string, value: string) => block("tool.probe", "b", ["a = 1", `{ c = ${value} }`]).replace("define tool.probe", target);
    expect(await inBothModes(kind + amended("override tool.probe", '"x"'))).toEqual([NUMBER]);
    expect(await inBothModes(kind + amended("replace tool.probe", '"x"'))).toEqual([NUMBER]);
    expect(await inBothModes(kind + amended("override tool", '"x"'))).toEqual([NUMBER]);
    expect(await inBothModes(kind + amended("override tool", "4"))).toEqual([]);
  });

  it("is held to its type in what `new` is given", async () => {
    const made = (items: string) => block("tool", "b", ["a = 1", "{ c = 1 }"]) + block("tool.listed", "b", ["a = 1", "{ c = 3 }"]) + inScene(`& local made = new tool { b = { ${items} } }`, "{made}");
    expect(await reports(made('a = 1, { c = "x" }'))).toEqual([NUMBER]);
    expect(await reports(made("a = 1, { c = 2 }"))).toEqual([]);
    expect(await reports(block("tool", "b", ["{ c = 1 }", '{ c = "t" }']) + inScene('& local made = new tool { b = { { c = "q" }, { c = 2 } } }', "{made}"))).toEqual([]);
  });
});

describe("a number in a definition's own body (I-4856)", () => {
  it.each<[string, string, string]>([
    ["plain", "[1] = 10", '[1] = "x"'],
    ["as a sum", "[1] = 10", '[0 + 1] = "x"'],
    ["negative", "[-1] = 10", '[-1] = "x"'],
    ["a fraction", "[1.5] = 10", '[1.5] = "x"'],
    ["0", "[0] = 10", '[0] = "x"'],
    ["written as text in the kind", '["1"] = 10', '[1] = "x"'],
    ["a table", "[1] = { c = 1 }", '[1] = { c = "x" }'],
    ["a block", "[1] { c = 1 }", '[1] { c = "x" }'],
    ["beside a name", "[1] = 10, a = 2", '[1] = "x", a = 3'],
  ])("is held to the type of the kind's value under it: %s", async (_, kind, own) => {
    expect(await inBothModes(body("weapon", ...kind.split(", ")) + body("weapon.axe", ...own.split(", ")))).toEqual([NUMBER]);
  });

  it("is held to the value under its own number alone", async () => {
    const kind = body("weapon", "[1] = 10", '[2] = "t"', "[0] = true");
    expect(await inBothModes(kind + body("weapon.axe", "[1] = 11", '[2] = "q"', "[0] = false"))).toEqual([]);
    expect(await inBothModes(kind + body("weapon.axe", '[1] = "x"', "[2] = 5"))).toEqual([NUMBER, wrong("5", "string", "number")]);
  });

  it("is held to the type that the kind writes for it", async () => {
    const kind = body("weapon", "[1]: number | string = 1", "a = 1");
    expect(await inBothModes(kind + body("weapon.axe", '[1] = "x"'))).toEqual([]);
    expect(await inBothModes(kind + body("weapon.axe", "[1] = true"))).toEqual([wrong("true", "number | string", "boolean")]);
  });

  it("has no report where the kind has no value under it", async () => {
    const kind = body("weapon", "[1] { cost = 1 }");
    expect(await inBothModes(kind + body("weapon.axe", '[2] = "x"', "[3] { cost = 2 }"))).toEqual([]);
    expect(await inBothModes(kind + body("weapon.axe", '["2"] = "x"'))).toEqual([`["2"]: ${unknownProperty("2", "weapon `axe`", '["2"]')}`]);
  });

  it("has its misspelt names reported where the kind has a block under it", async () => {
    const kind = body("weapon", "[1] { cost = 1 }");
    expect(await inBothModes(kind + body("weapon.axe", "[1] { cots = 1 }"))).toEqual([`cots: ${unknownProperty("cots", "weapon `axe`", "cots", "cost")}`]);
    expect(await inBothModes(kind + body("weapon.axe", "[1] = { cots = 1 }"))).toEqual([`cots: ${unknownPropertyInTable("cots", "weapon `axe`", "[1] { declare cots = … }", "cost")}`]);
    expect(await inBothModes(kind + body("weapon.axe", "[1] { declare cots = 1 }"))).toEqual([]);
  });

  it("is held to its type in what `new` is given", async () => {
    const made = (given: string) => body("weapon", '[0] = "q"', "[1] = 10", "[2] { cost = 1 }") + inScene(`& local made = new weapon { ${given} }`, "{made}");
    expect(await reports(made('[1] = "x"'))).toEqual([NUMBER]);
    expect(await reports(made('[2] = { cost = "x" }'))).toEqual([NUMBER]);
    expect(await reports(made('[1] = 5, [2] = { cost = 2 }, [3] = "x"'))).toEqual([]);
  });

  it("is held to its type in an `override`", async () => {
    const weapons = body("weapon", "[1] = 10") + body("weapon.axe", "[1] = 11");
    expect(await inBothModes(weapons + lines("override weapon.axe {", '  [1] = "x"', "}"))).toEqual([NUMBER]);
    expect(await inBothModes(weapons + lines("override weapon {", '  [1] = "x"', "}"))).toEqual([NUMBER]);
  });
});

describe("the items of a definition after an edit are checked as a new checker checks them (I-5101)", () => {
  const sessionOf = (kind: string, own: string) => livingSession({ [MAIN]: own + SCENE, [OTHER]: kind });

  it.each<[string, string, string, [string, string, string, string[]][]]>([
    ["of an item beside a name", block("tool", "b", ["a = 1", "{ c = 1 }"]), block("tool.probe", "b", ["a = 1", "{ c = 2 }"]), [
      [MAIN, "{ c = 2 }", '{ c = "x" }', [NUMBER]],
      [OTHER, "{ c = 1 }", '{ c = "t" }', []],
    ]],
    ["of a number in the body", body("weapon", "[1] = 10"), body("weapon.axe", "[1] = 11"), [
      [MAIN, "[1] = 11", '[1] = "x"', [NUMBER]],
      [OTHER, "[1] = 10", "[2] = 10", []],
    ]],
    ["of the kind's items to plain values", block("tool", "b", ["a = 1", "{ c = 1 }"]), block("tool.probe", "b", ["a = 1", "{ c = 2 }"]), [
      [OTHER, "{ c = 1 }", "5", [wrong("{ c = 2 }", "number", "{ c: number }")]],
    ]],
  ])("%s", async (_, kind, own, edits) => {
    const session = sessionOf(kind, own);
    expect((await session.step()).found).toEqual([]);
    for (const [uri, before, after, found] of edits) {
      session.edit(uri, before, after);
      expect((await session.step()).found).toEqual(found);
    }
  });
});

describe("the run of a list's numbers (I-5101)", () => {
  it("has its one report beside the type of the item", async () => {
    expect((await inBothModes(block("shadow.probe", "layers", ['[2] = { opacity = "x" }']))).sort()).toEqual([wrong('"x"', "number?", "string"), `2: ${coded("list-gap")}`].sort());
  });
});
