import { describe, expect, it, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { ChunkStore } from "../../src/program/ChunkStore";
import { compileScript } from "../program/programHarness";
import { reportText } from "../reportText";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, SCENE, STRICT, withoutUnused, written, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 240_000 });

const reports = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text, ...files }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => `${written(text, diagnostic)}: ${reportText(diagnostic).split(/\s*\n\s*/).join(" ")}`);
};

const inBothModes = async (text: string, files: Record<string, string> = {}): Promise<string[]> => {
  const found = await reports(text, files);
  expect(await reports(STRICT + text, files)).toEqual(found);
  return found;
};

const define = (head: string, ...fields: string[]) => lines(`${head} {`, ...fields.map((field) => `  ${field}`), "}");

const storyBlock = (text: string, name: string): unknown => {
  const { program } = compileScript(text, { seedBuiltinsIntoStory: true });
  const story = buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, Record<string, unknown>>>;
  return story["tool"]![name]!["b"];
};

const KEYS: [key: string, path: string][] = [
  ['["1"]', "[1]"],
  ["[1]", "[1]"],
  ["[0]", "[0]"],
  ["[-1]", "[-1]"],
  ["[1.5]", "[1.5]"],
  ["[-0.25]", "[-0.25]"],
  ["[1e21]", '["1e+21"]'],
  ['["01"]', '["01"]'],
  ['["1.50"]', '["1.50"]'],
  ['["-0"]', '["-0"]'],
  ['["a b"]', '["a b"]'],
  ['["a-b"]', '["a-b"]'],
  ['["end"]', '["end"]'],
  ['["1st"]', '["1st"]'],
  ['["é"]', '["é"]'],
  ['[""]', '[""]'],
  ['["say \\"hi\\""]', '["say \\"hi\\""]'],
  ['["back\\\\slash"]', '["back\\\\slash"]'],
  ['["a\\{b"]', '["a\\{b"]'],
  ['["tab\\there"]', '["tab\\there"]'],
  ['["bell\\007"]', '["bell\\007"]'],
  ['["sep\\u{2028}"]', '["sep\\u{2028}"]'],
  ["a", ".a"],
  ['["continue"]', ".continue"],
  ["a@b", ".a@b"],
];

const misfit = (value: string, expected: string, found: string) => wrong(value, expected, found).replace(", but got", " but got");

describe("the name of a kind's block in a type message (I-5143)", () => {
  it("is a path that a script can write, for a number and for text alike", async () => {
    for (const value of ["5", '"x"']) {
      const text = KEYS.map(([key], at) => define(`define tool${at}`, `${key} = { c = 1 }`) + define(`define tool${at}.bad`, `${key} = ${value}`)).join("") + SCENE;
      expect(await inBothModes(text)).toEqual(KEYS.map(([, path], at) => wrong(value, `tool${at}${path}`, value === "5" ? "number" : "string")));
    }
  });

  it("names a block inside such a block, and an item of a list under it", async () => {
    const kind = define("define tool", '["a b"] = { ["end"] = { c = 1 }, l = { { d = { e = 1 } } } }', "[0] = { l = { { d = { e = 1 } } } }");
    for (const [value, found] of [["5", "number"], ['"x"', "string"]] as const) {
      const text = kind + define("define tool.bad", `["a b"] = { ["end"] = ${value}, l = { { d = ${value} } } }`, `[0] = { l = { { d = ${value} } } }`) + SCENE;
      expect(await inBothModes(text)).toEqual(['tool["a b"]["end"]', 'tool["a b"].l[1].d', "tool[0].l[1].d"].map((path) => wrong(value, path, found)));
    }
  });

  it("is the same in an `override`, a `replace` and what `new` is given", async () => {
    const kind = define("define tool", '["a b"] = { c = 1 }') + define("define tool.bad", '["a b"] = { c = 2 }');
    for (const [value, found] of [["5", "number"], ['"x"', "string"]] as const) {
      const report = [wrong(value, 'tool["a b"]', found)];
      for (const head of ["override tool.bad", "replace tool.bad", "override tool"]) expect(await inBothModes(kind + define(head, `["a b"] = ${value}`) + SCENE)).toEqual(report);
      expect(await inBothModes(kind + inScene(`& local made = new tool { ["a b"] = ${value} }`, "{made}"))).toEqual(report);
    }
  });

  it("is the same where a scene assigns the block", async () => {
    const text = define("define tool", '["a b"] = { c = 1 }') + define("define tool.bad", "") + inScene('& tool.bad["a b"] = 5', "Hi.");
    expect(await reports(STRICT + text)).toEqual([wrong("5", 'tool["a b"]', "number")]);
  });
});

const KIND = define("define tool", "b { a = 1, { c = 1 } }");
const WHOLE = "{ 1: { c: number }, a: number }";

describe("a list that takes the place of a block with names and items (I-5144)", () => {
  it.each<[string, string, string, string]>([
    ["tables", "b { a = 1, { c = 1 } }", "{ { c = 3 } }", WHOLE],
    ["two tables", 'b { a = 1, { c = 1 }, { c = "t" } }', "{ { c = 3 } }", "{ 1: { c: number }, 2: { c: string }, a: number }"],
    ["plain items and tables", "b { a = 1, 5, { c = 1 } }", "{ 6 }", "{ 1: number, 2: { c: number }, a: number }"],
    ["an item with a number of its own", "b { a = 1, [5] = { c = 1 } }", "{ { c = 3 } }", "{ 5: { c: number }, a: number }"],
  ])("is reported once for the names it lacks: %s", async (_, kind, list, whole) => {
    const text = define("define tool", kind) + define("define tool.base", `b = ${list}`) + SCENE;
    expect(await inBothModes(text)).toEqual([wrong(list, whole, "{any}")]);
    expect(storyBlock(text, "base")).not.toHaveProperty("a");
  });

  it("keeps the reports of the kinds that were reported", async () => {
    expect(await inBothModes(define("define tool", "b { a = 1, 5 }") + define("define tool.base", "b = { 6 }") + SCENE)).toEqual([wrong("{ 6 }", "{ 1: number, a: number }", "{number}")]);
    expect(await inBothModes(define("define tool", "b {", "  a = 1", "  ...", "  { c = 1 }", "}") + define("define tool.base", "b = { { c = 3 } }") + SCENE)).toEqual([wrong("{ { c = 3 } }", WHOLE, "{any}")]);
    expect(await inBothModes(define("define tool", "b { a = 1, n { c = 1 } }") + define("define tool.base", "b = { { c = 3 } }") + SCENE)).toEqual([wrong("{ { c = 3 } }", "{ a: number, n: { c: number } }", "{any}")]);
  });

  it("is reported for its names and for a wrong item of its own apart", async () => {
    expect(await inBothModes(KIND + define("define tool.base", 'b = { { c = "x" } }') + SCENE)).toEqual([wrong('{ { c = "x" } }', WHOLE, "{any}"), wrong('"x"', "number", "string")]);
  });

  it("is reported where a parent or an `override` of the kind declares the name", async () => {
    const whole = "{ [number]: { c: number }, a: number }";
    const parent = define("define tool", "b { { c = 1 } }") + define("define tool.parent", "b { declare a = 1, { c = 2 } }");
    expect(await inBothModes(parent + define("define tool.child as parent", "b = { { c = 3 } }") + SCENE)).toEqual([wrong("{ { c = 3 } }", whole, "{any}")]);
    const amended = define("define tool", "b { { c = 1 } }") + define("override tool", "b { declare a = 1 }");
    expect(await inBothModes(amended + define("define tool.base", "b = { { c = 3 } }") + SCENE)).toEqual([wrong("{ { c = 3 } }", whole, "{any}")]);
  });

  it.each<[string, string, string]>([
    ["over its own record", define("define tool.base", "b { a = 2, { c = 2 } }") + define("override tool.base", "b = { { c = 3 } }"), "base"],
    ["in a `replace`", define("define tool.base", "b { a = 2, { c = 2 } }") + define("replace tool.base", "b = { { c = 3 } }"), "base"],
    ["over a parent's record", define("define tool.base", "b { a = 2, { c = 2 } }") + define("define tool.child as base", "b = { { c = 3 } }"), "child"],
    ["in an `override` of the kind", define("override tool", "b = { { c = 3 } }"), "$default"],
  ])("is reported where the story loses the name: %s", async (_, statements, name) => {
    const text = KIND + statements + SCENE;
    expect(await inBothModes(text)).toEqual([wrong("{ { c = 3 } }", WHOLE, "{any}")]);
    expect(storyBlock(text, name)).toEqual([{ c: 3 }]);
  });

  it("is reported in what `new` is given, and in a scene in `strict`", async () => {
    expect(await inBothModes(KIND + inScene("& local made = new tool { b = { { c = 3 } } }", "{made}"))).toEqual([wrong("{ { c = 3 } }", WHOLE, "{any}")]);
    const assigned = KIND + define("define tool.base", "") + inScene("& tool.base.b = { { c = 3 } }", "Hi.");
    expect(await reports(assigned)).toEqual([]);
    expect(await reports(STRICT + assigned)).toEqual([`{ { c = 3 } }: Table type '{{ c: number }}' not compatible with type '${WHOLE}' because the former is missing field 'a'`]);
  });

  it.each<[string, string]>([
    ["over items alone", define("define tool", "b { { c = 1 } }") + define("define tool.base", "b = { { c = 3 } }")],
    ["over items with numbers alone", define("define tool", "b { [5] = { c = 1 } }") + define("define tool.base", "b = { { c = 3 } }")],
    ["over a name that may be `nil`", define("define tool", "b { a: number? = 1, { c = 1 } }") + define("define tool.base", "b = { { c = 3 } }")],
    ["over an open mark and items", define("define tool", "b {", "  ...", "  { c = 1 }", "}") + define("define tool.base", "b = { { c = 3 } }")],
    ["that gives the names", KIND + define("define tool.base", "b = { a = 2, { c = 3 } }")],
    ["with numbers that do not run from 1, which is laid over the block", KIND + define("define tool.base", "b = { [2] = { c = 3 } }")],
    ["that a later `override` gives the name again", KIND + define("define tool.base", "b = { { c = 3 } }") + define("override tool.base", "b = { a = 9 }")],
  ])("has no report: a list %s", async (_, text) => {
    expect(await inBothModes(text + SCENE)).toEqual([]);
  });
});

describe("a table with the names and the items of a block (I-5196)", () => {
  const ITEM = define("define item", "b {", "  mood: number = 1", "  { look: number = 1 }", "}") + define("define item.axe", "b = mine");
  const LOOK = "{ 1: { look: number }, mood: number }";

  it("fits the block where a store or a constant of any file gives it", async () => {
    const mine = "mine = { mood = 1, { look = 1 } }";
    expect(await inBothModes(lines(`store ${mine}`) + ITEM + SCENE)).toEqual([]);
    expect(await inBothModes(lines(`const ${mine}`) + ITEM + SCENE)).toEqual([]);
    expect(await inBothModes(ITEM + SCENE, { [OTHER]: lines(`store ${mine}`) })).toEqual([]);
  });

  it("is reported without the item, without the name and with a wrong item", async () => {
    const given = (table: string) => inBothModes(lines(`store mine = ${table}`) + ITEM + SCENE);
    expect(await given("{ mood = 1 }")).toEqual([misfit("mine", LOOK, "{ mood: number }")]);
    expect(await given("{ { look = 1 } }")).toEqual([misfit("mine", LOOK, "{{ look: number }}")]);
    expect(await given('{ mood = 1, { look = "x" } }')).toEqual([expect.stringContaining("Expected property `look` in the indexer result to be `number`")]);
  });

  it.each<[string, string, string[], string[]]>([
    ["plain items", "b { a = 1, 5 }", ["{ a = 2, 6 }", '{ a = 2, ["1"] = 6 }'], ["{ a = 2 }", "{ 6 }", '{ a = 2, "x" }']],
    ["plain items and tables", "b { a = 1, 5, { c = 1 } }", ["{ a = 2, 6, { c = 2 } }", "{ a = 2, 6 }"], ["{ a = 2 }", "{ a = 2, true }"]],
    ["an item with the number 0", 'b { a = 1, [0] = "zero", { c = 1 } }', ['{ a = 2, [0] = "q", { c = 2 } }'], ["{ a = 2 }", "{ a = 2, true }"]],
    ["tables of two types", 'b { a = 1, { c = 1 }, { c = "t" } }', ['{ a = 2, { c = 2 }, { c = "q" } }'], ["{ a = 2, { c = true } }"]],
    ["a number written as text", 'b { a = 1, ["1"] = { c = 1 } }', ["{ a = 2, { c = 2 } }", '{ a = 2, ["1"] = { c = 2 } }'], ["{ a = 2 }", '{ a = 2, { c = "x" } }']],
    ["an open mark", "b {\n  a = 1\n  ...\n  { c = 1 }\n}", ["{ a = 2, { c = 2 } }", "{ a = 2, z = 1, { c = 2 } }"], ["{ a = 2 }", '{ a = 2, { c = "x" } }']],
    ["an item that holds names and items", "b { a = 1, { n = 1, { c = 1 } } }", ["{ a = 2, { n = 2, { c = 2 } } }"], ["{ a = 2, { { c = 2 } } }"]],
  ])("is held to the block's names and items: %s", async (_, kind, right, bad) => {
    const given = (table: string) => inBothModes(lines(`store mine = ${table}`) + define("define tool", kind) + define("define tool.base", "b = mine") + SCENE);
    for (const table of right) expect([table, await given(table)]).toEqual([table, []]);
    for (const table of bad) expect([table, (await given(table)).length]).toEqual([table, 1]);
  });

  const STORES = lines("store full = { a = 3, { c = 3 } }", "store named = { a = 3 }", "store listed = { { c = 3 } }");

  it.each<[string, (value: string) => string, string, string[]]>([
    ["an `override` over the definition's record", (value) => define("define tool.base", "b { a = 2, { c = 2 } }") + define("override tool.base", `b = ${value}`), "base", ["listed"]],
    ["an `override` over a record without the block", (value) => define("define tool.base", "") + define("override tool.base", `b = ${value}`), "base", ["named", "listed"]],
    ["a `replace`", (value) => define("define tool.base", "b { a = 2, { c = 2 } }") + define("replace tool.base", `b = ${value}`), "base", ["named", "listed"]],
    ["a definition with a parent", (value) => define("define tool.base", "b { a = 2, { c = 2 } }") + define("define tool.child as base", `b = ${value}`), "child", ["named", "listed"]],
    ["an `override` of the kind", (value) => define("override tool", `b = ${value}`), "$default", ["listed"]],
  ])("agrees with the story: %s", async (_, statements, name, reported) => {
    for (const value of ["full", "named", "listed"]) {
      const text = STORES + KIND + statements(value) + SCENE;
      const block = storyBlock(text, name) as Record<string, unknown>;
      const isWhole = !Array.isArray(block) && "a" in block && "1" in block;
      expect([value, isWhole]).toEqual([value, !reported.includes(value)]);
      expect([value, (await inBothModes(text)).length]).toEqual([value, isWhole ? 0 : 1]);
    }
  });

  it("fits what `new` is given and a scene's assignment in `strict`", async () => {
    const text = (value: string) => STORES + KIND + define("define tool.base", "") + inScene(`& tool.base.b = ${value}`, `& local made = new tool { b = ${value} }`, "{made}");
    for (const value of ["full", "{ a = 3, { c = 3 } }", "{ a = 3, [1] = { c = 3 } }"]) expect(await inBothModes(text(value))).toEqual([]);
    expect(await reports(STRICT + text("named"))).toEqual([misfit("named", WHOLE, "{ a: number }"), misfit("named", WHOLE, "{ a: number }")]);
    expect(await reports(STRICT + text("{ a = 3 }"))).toEqual([`{ a = 3 }: Table type '{ a: number }' not compatible with type '${WHOLE}' because the former is missing field '1'`]);
  });

  it("fits a property whose type is the kind, and one that holds a definition of it", async () => {
    const team = define("define tool.other", "") + define("define team", "leader: tool = tool.other", "held = tool.other");
    const text = (given: string) => lines(`store mine = { b = ${given} }`) + KIND + team + define("define team.red", "leader = mine", "held = mine") + SCENE;
    expect(await inBothModes(text("{ a = 3, { c = 3 } }"))).toEqual([]);
    expect((await inBothModes(text("{ a = 3 }"))).length).toBe(2);
    const local = (given: string) => STRICT + KIND + inScene(`& local held: tool = { b = ${given} }`, "{held.b.a}");
    expect(await reports(local("{ a = 3, { c = 3 } }"))).toEqual([]);
    expect(await reports(local("{ { c = 3 } }"))).toEqual(["{ { c = 3 } }: Table type '{{ c: number }}' not compatible with type 'tool.b' because the former is missing field 'a'"]);
  });

  it("takes the block of another definition and an annotation of the same type", async () => {
    const plain = define("define tool", "b { a = 1, 5 }") + define("define tool.other", "b { a = 2, 6 }");
    for (const kind of [KIND + define("define tool.other", "b { a = 2, { c = 2 } }"), plain]) {
      expect(await inBothModes(kind + define("define tool.base", "b = tool.other.b") + inScene("& tool.base.b = tool.other.b", "Hi."))).toEqual([]);
    }
    expect(await inBothModes(KIND + define("define tool.base", "b: { a: number, [number]: { c: number } } = { a = 2, { c = 2 } }") + SCENE)).toEqual([]);
    expect(await inBothModes(lines("store mine: { a: number, [number]: { c: number } } = { a = 2, { c = 2 } }") + KIND + define("define tool.base", "b = mine") + SCENE)).toEqual([]);
  });
});

describe("edits of names and items (I-5147)", () => {
  it("give the reports of a new checker", async () => {
    const session = livingSession({ [MAIN]: lines("store mine = { a = 3, { c = 3 } }") + KIND + define("define tool.base", "b = mine") + define("define tool.list", "b = { a = 2, { c = 3 } }") + SCENE });
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, "{ a = 2, { c = 3 } }", "{ { c = 3 } }");
    const listed = await session.step();
    expect(listed.found).toEqual([wrong("{ { c = 3 } }", WHOLE, "{any}")]);
    expect(listed.checked).toBe(1);
    session.edit(MAIN, "b { a = 1, { c = 1 } }", "b { { c = 1 } }");
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, "b { { c = 1 } }", 'b { { c = 1 }, ["a b"] = { d = 1 } }');
    expect((await session.step()).found).toHaveLength(2);
    session.edit(MAIN, "{ a = 3, { c = 3 } }", '{ ["a b"] = { d = 2 }, { c = 3 } }');
    expect((await session.step()).found).toEqual([wrong("{ { c = 3 } }", '{ 1: { c: number }, ["a b"]: { d: number } }', "{any}")]);
  });
});
