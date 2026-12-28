import { afterEach, describe, expect, test, vi } from "vitest";
import { AnalysisSession, disposeAnalyses, newCompiler, URI } from "../analysis-backend/analysisSession";
import { compileTyped } from "./compiledTypes";
import { coded, reportText } from "../reportText";

vi.setConfig({ testTimeout: 60000 });
afterEach(disposeAnalyses);

const OTHER_URI = "inmemory:///other.sd";

const script = (mode: string, body: string) => `---\ntypecheck: ${mode}\n---\n${body}`;
const indented = (lines: readonly string[], by: string) => lines.map((line) => `${by}${line}\n`).join("");
const START = "scene start\n  Hello.\nend\n";

const PLACES = {
  "a function": (lines: readonly string[]) => `function f()\n${indented(lines, "  ")}end\n${START}`,
  "a scene": (lines: readonly string[]) => `scene start\n${indented(lines, "  ")}  Hello.\nend\n`,
  "a branch": (lines: readonly string[]) => `scene start\n  Hello.\n  branch side\n${indented(lines, "    ")}    Hello.\n`,
};

async function typeWarnings(body: string, mode = "strict", others: Record<string, string> = {}): Promise<string[]> {
  const text = script(mode, body);
  const lines = text.split("\n");
  const { program } = await compileTyped(newCompiler({ [URI]: text, ...others }), URI);
  return (program.diagnostics?.[URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ code, data, range: { start }, message }) => `${lines[start.line]!.trim()} | ${reportText({ code, message, data })}`);
}

const mismatch = (statement: string, expected: string, got: string) => `${statement} | Expected this to be '${expected}', but got '${got}'`;
const READ = "local g: thread = a";
const read = (type: string) => mismatch(READ, "thread", type);

type Row = readonly [store: string, statements: readonly string[], expected: readonly string[]];

const HELD: readonly Row[] = [
  ["store a = 5", ['a = "none"'], [mismatch('a = "none"', "number", "string")]],
  ["store a = 5", ["a = false", "a = 7"], [mismatch("a = false", "number", "boolean")]],
  ["store a = 5", ["a = 7", "a = false"], [mismatch("a = false", "number", "boolean")]],
  ["store a = 5", ["a = false", READ], [mismatch("a = false", "number", "boolean"), read("boolean")]],
  ["store a = 5", [READ, "a = 7"], [read("number")]],
  ["store a = 5", ["a = nil"], [mismatch("a = nil", "number", "nil")]],
  ["store a = 5", ["a = a + 1", "a += 1"], []],
  ["store a = true", ["a = false", READ], [read("boolean")]],
  ['store a = "x"', ['a = "y"', "a = 1"], [mismatch("a = 1", "string", "number")]],
  ['store a, b = 1, "x"', ['a = "y"', "b = 2"], [mismatch('a = "y"', "number", "string"), mismatch("b = 2", "string", "number")]],
  ["store a: number | string = 5", ['a = "none"'], []],
  ["store a: number = 5", ["a = false", READ], [mismatch("a = false", "number", "boolean"), read("boolean")]],
  [
    "store a = { hp = 5 }",
    ["a = { mp = 2 }", READ],
    ["a = { mp = 2 } | Table type '{ mp: number }' not compatible with type '{ hp: number }' because the former is missing field 'hp'", read("{ mp: number }")],
  ],
  ["store a = { hp = 5 }", ['a.hp = "x"'], [mismatch('a.hp = "x"', "number", "string")]],
  ["store a = { 1, 2 }", ["a[3] = 4", 'a[4] = "x"'], [mismatch('a[4] = "x"', "number?", "string")]],
];

const EMPTY: readonly Row[] = [
  ["store a = nil", ["a = 5", READ], [read("number")]],
  ["store a = nil", ["a = 5", 'a = "x"'], []],
  ["store a = nil", ["a = { hp = 1 }", "a.mp = 2"], []],
  ["store a", ["a = 5", READ], [read("number")]],
  ["store a = (nil)", ["a = 5"], []],
  ["store b, a = 1", ["a = 5", "b = 2"], []],
  ["store a = {}", ["a.hp = 1"], []],
  ["store a = {}", ["a[1] = 1", "local first: string = a[1]"], []],
  ["store a = {}", ["a = { mp = 2 }", READ], [read("{ mp: number }")]],
  ["store a = {}", ["a.hp = 1", "a = { mp = 2 }", READ], [read("{ mp: number }")]],
  ["store a = {}", ["a = 5"], []],
];

const TYPED_FIELD = `a.mp = 2 | ${coded("undeclared-property", { property: "mp", owner: "store `a`" })}`;

const NEW_FIELDS: readonly Row[] = [
  ["store a = { hp = 5 }", ["a.mp = 2", READ], [read("{ hp: number, mp: number }")]],
  ["store a = { hp = 5 }", ["a.mp = 2", "local x: string = a.mp"], [mismatch("local x: string = a.mp", "string", "number")]],
  ["store a = { hp = 5 }", ["a = { hp = 6 }", "a.mp = 1"], []],
  ["store a = { bag = {} }", ["a.bag.x = 1"], []],
  ["store a: { hp: number } = { hp = 1 }", ["a.mp = 2"], [TYPED_FIELD]],
];

describe.each([
  ["a store is held to the type of its first value", HELD],
  ["a store that starts as nil or {} has no type yet", EMPTY],
  ["a field added to a store's table", NEW_FIELDS],
])("%s, alike in a function, a scene and a branch (I-4264)", (_name, rows) => {
  test.each(rows)("%s: %j", async (store, statements, expected) => {
    const found: Record<string, string[]> = {};
    for (const [place, wrap] of Object.entries(PLACES)) found[place] = await typeWarnings(`${store}\n${wrap(statements)}`);
    expect(found).toEqual(Object.fromEntries(Object.keys(PLACES).map((place) => [place, expected])));
  });

  test("nonstrict reports only a name that a written type does not have", async () => {
    for (const [store, statements, expected] of rows)
      for (const wrap of Object.values(PLACES)) expect([store, await typeWarnings(`${store}\n${wrap(statements)}`, "nonstrict")]).toEqual([store, expected.filter((text) => text === TYPED_FIELD)]);
  });
});

test("a store assigned in two scenes has the type of its first value in both (I-4264)", async () => {
  const scenes = (one: string, two: string) => `store gold = 5\nscene start\n  ${one}\n  -> two\nend\nscene two\n  ${two}\n  Hello.\nend\n`;
  expect(await typeWarnings(scenes("gold = false", "gold = 7"))).toEqual([mismatch("gold = false", "number", "boolean")]);
  expect(await typeWarnings(scenes("gold = 7", "gold = false"))).toEqual([mismatch("gold = false", "number", "boolean")]);
});

test.each(Object.entries(PLACES))("a store of another file is any value in %s (I-4264)", async (_place, wrap) => {
  const other = { [OTHER_URI]: "store gold = 5\n" };
  for (const statements of [["gold = false", "gold = 7"], ["local n: string = gold", "gold = 7", 'gold = "x"']]) {
    expect(await typeWarnings(wrap(statements), "strict", other)).toEqual([]);
  }
});

test.each(Object.entries(PLACES))("a name that only a definition of a kind has is a new global in %s (I-4264)", async (_place, wrap) => {
  const body = wrap(["thing = 5", 'thing = "x"']);
  expect(await typeWarnings(`define character.thing {\n  name = "T"\n}\n${body}`)).toEqual([
    "thing = 5 | Unknown global 'thing'; consider assigning to it first",
    mismatch('thing = "x"', "number", "string"),
  ]);
  expect(await typeWarnings(`define thing {\n  name = "T"\n}\n${body}`)).toEqual([]);
});

describe("a function above the store that it assigns (I-4264)", () => {
  const above = (store: string, ...statements: string[]) => typeWarnings(`function f()\n${indented(statements, "  ")}end\n${store}\n${START}`);

  test.each([
    ["store a = 5", ["a = false", "a = 7"], [mismatch("a = false", "number", "boolean")]],
    ["store a = 5", [READ, "a = 7"], [read("number")]],
    ["store a = nil", ["a = 5"], []],
    ["store a = {}", ["a = { mp = 2 }"], []],
    ["store a = { hp = 5 }", ["a.mp = 1", "a = { hp = 6, mp = 2 }"], []],
    ['store a, b = 1, "x"', ["b = 2"], [mismatch("b = 2", "string", "number")]],
    ["const base = 5\nstore a = base", ["a = false"], [mismatch("a = false", "number", "boolean")]],
    ["function make()\n  return 5\nend\nstore a = make()", ["a = false"], [mismatch("a = false", "number", "boolean")]],
    ["function reset()\n  a = 1\n  return 5\nend\nstore a = reset()", ["a = false"], []],
  ])("%s: %j", async (store, statements, expected) => {
    expect(await above(store, ...statements)).toEqual(expected);
  });

  test("a function that only reads the store has any value, as it had", async () => {
    expect(await above("store a = 5", READ)).toEqual([]);
  });
});

test("an edited first value is checked again only where the store is used (I-4264)", async () => {
  const session = await AnalysisSession.start(
    script("strict", "store x = 1\n\nscene start\n  x = 2\nend\n\nscene grow\n  x.hp = 1\nend\n\nscene other\n  local m: string = 5\nend\n"),
  );
  const after = async (find: string, replacement: string) => {
    const step = await session.edit(find, replacement);
    expect(step.warm.diagnostics).toEqual(step.fresh.diagnostics);
    expect(step.warm.types).toEqual(step.fresh.types);
    return { at: step.warm.diagnostics[URI]!.map((text) => text.split(":")[0]), checked: step.checked };
  };
  expect(await after("store x = 1", "store x = 3")).toEqual({ at: ["10", "14"], checked: 1 });
  expect(await after("store x = 3", 'store x = "a"')).toEqual({ at: ["6", "10", "14"], checked: 3 });
  expect(await after('store x = "a"', "store x = nil")).toEqual({ at: ["14"], checked: 3 });
  expect(await after("store x = nil", "store x = {}")).toEqual({ at: ["14"], checked: 1 });
  expect(await after("store x = {}", "store x = { mp = 1 }")).toEqual({ at: ["6", "14"], checked: 3 });
  expect(await after("store x = { mp = 1 }", "store x: { mp: number } = { mp = 1 }")).toEqual({ at: ["6", "10", "14"], checked: 3 });
  expect(await after("x.hp = 1", "x.mp = 1")).toEqual({ at: ["6", "14"], checked: 1 });
});
