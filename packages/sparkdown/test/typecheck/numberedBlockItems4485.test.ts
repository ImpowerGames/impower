import { describe, expect, it, vi } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { ChunkStore } from "../../src/program/ChunkStore";
import { inScene, livingSession, reports, SCENE } from "./typeReports";
import { compilerOf, edit, lines, MAIN, textOf } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

const BAG = lines("define bag {", "  items = {}", "}");
const GAP = coded("list-gap");

const table = (kind: string, list: string, items: readonly string[], keyword = "define") => lines(`${keyword} ${kind} {`, `  ${list} = {`, ...items.map((item) => `    ${item},`), "  }", "}");
const block = (kind: string, list: string, items: readonly string[], keyword = "define") => lines(`${keyword} ${kind} {`, `  ${list} {`, ...items.map((item) => `    ${item}`), "  }", "}");

const own = (record: unknown, ...path: string[]): unknown => path.reduce<unknown>((held, key) => (held as Record<string, unknown> | undefined)?.[key], record);

const heldBy = (compiler: SparkdownCompiler, type: string, name: string, property: string) => {
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const story = buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!));
  return {
    context: own(program.context, type, name, property),
    definition: own(program.chunks?.tables?.structDefinitions, type, name, property),
    story: own(story, type, name, property),
  };
};

const everywhere = (value: unknown) => ({ context: value, definition: value, story: value });

const heldInBoth = (items: readonly string[]) => {
  const inTable = heldBy(compilerOf({ [MAIN]: BAG + table("bag.probe", "items", items) + SCENE }), "bag", "probe", "items");
  const inBlock = heldBy(compilerOf({ [MAIN]: BAG + block("bag.probe", "items", items) + SCENE }), "bag", "probe", "items");
  expect(inBlock).toEqual(inTable);
  return inBlock;
};

const reportsInBoth = async (kind: string, list: string, items: readonly string[], keyword = "define", before = "") => {
  const inTable = await reports(before + table(kind, list, items, keyword) + SCENE);
  expect(await reports(before + block(kind, list, items, keyword) + SCENE)).toEqual(inTable);
  return inTable;
};

const gapsIn = (found: readonly string[]) => found.flatMap((report) => (report.endsWith(`: ${GAP}`) ? [report.slice(0, -GAP.length - 2)] : []));

const asEntry = (index: string) => `${index}: Table index ${Number(index)} is a duplicate; previously defined as a list entry`;
const atLine = (index: string, line: number) => `${index}: Table index ${Number(index)} is a duplicate; previously defined at line ${line}`;

describe("the numbered items of a definition's list (I-4485)", () => {
  it.each<[string, string[], unknown]>([
    ["in order", ["[1] = 10", "[2] = 20"], [10, 20]],
    ["out of order", ["[2] = 20", "[3] = 30", "[1] = 10"], [10, 20, 30]],
    ["after an item without a number", ["10", "[2] = 20"], [10, 20]],
    ["as a sum and in parentheses", ["[0 + 1] = 10", "[(2)] = 20"], [10, 20]],
    ["with a number that an item without one has", ["5", "[1] = 10"], [10]],
    ["with a number before the item without one that has it", ["[1] = 10", "5"], [5]],
    ["with one number twice", ["[1] = 10", "[1] = 11"], [11]],
    ["with one of them nil", ["[1] = nil", "[2] = 20"], { "2": 20 }],
    ["with one of them nil after it had a value", ["[2] = 20", "[2] = nil", "[1] = 10"], [10]],
    ["with a number in quotes that is nil", ['["1"] = nil', "[2] = 20"], { "2": 20 }],
    ["with a number in quotes that is nil after the number had a value", ["[1] = 10", '["1"] = nil', "[2] = 20"], { "2": 20 }],
    ["with a name that is nil", ["a = nil", "[2] = 20", "[1] = 10"], [10, 20]],
    ["with names, one of them nil", ["a = nil", "b = 2"], { b: 2 }],
    ["with a gap", ["[1] = 10", "[3] = 30"], { "1": 10, "3": 30 }],
    ["not from 1", ["[2] = 20"], { "2": 20 }],
    ["with 0, a negative number and a fraction", ["[0] = 1", "[-1] = 2", "[1.5] = 3"], { "0": 1, "-1": 2, "1.5": 3 }],
    ["with minus 0", ["[-0] = 1"], { "0": 1 }],
    ["with tables in them", ["[2] = { a = 1 }", "[1] = { [2] = 6, [1] = 5 }"], [[5, 6], { a: 1 }]],
  ])("are held alike by the context, the definition and the story in both forms: %s", (_, items, value) => {
    expect(heldInBoth(items)).toEqual(everywhere(value));
  });

  it("are held alike where a nested block gives them", () => {
    const items = ["[2] { a = 1 }", "[1] {", "  [2] = 6", "  [1] = 5", "}"];
    expect(heldBy(compilerOf({ [MAIN]: BAG + block("bag.probe", "items", items) + SCENE }), "bag", "probe", "items")).toEqual(everywhere([[5, 6], { a: 1 }]));
  });

  it("take the place of a built-in kind's list", () => {
    const named = ["a = nil", "[1] = { x = 1 }"];
    expect(heldBy(compilerOf({ [MAIN]: block("shadow.probe", "layers", named) + SCENE }), "shadow", "probe", "layers")).toEqual(everywhere([{ x: 1 }]));
    const items = ["[2] = { opacity = 0.25 }", "[1] = { opacity = 0.5 }"];
    expect(heldBy(compilerOf({ [MAIN]: block("shadow.probe", "layers", items) + SCENE }), "shadow", "probe", "layers")).toEqual(everywhere([{ opacity: 0.5 }, { opacity: 0.25 }]));
  });
});

describe("a repeated number in a definition's block (I-4481)", () => {
  it.each<[string, string[], string[]]>([
    ["of an item without a number", ["5", "[1] = 10"], [asEntry("1")]],
    ["of an item without a number after it", ["[1] = 10", "5"], [asEntry("1")]],
    ["of another number", ["[1] = 10", "[2] = 20", "[1] = 11"], [atLine("1", 6)]],
    ["written another way", ["[2] = 20", "[0x2] = 21", "[2.0] = 22"], [atLine("0x2", 6), atLine("2.0", 6)]],
    ["that is 0", ["[0] = 1", "[0] = 2"], [atLine("0", 6)]],
    ["at the highest number that is compared", ["[2147483647] = 1", "[2147483647] = 2"], [atLine("2147483647", 6)]],
    ["above it", ["[2147483648] = 1", "[2147483648] = 2"], []],
    ["that is negative", ["[-1] = 1", "[-1] = 2"], []],
    ["that is a fraction", ["[1.5] = 1", "[1.5] = 2"], []],
    ["that is a sum", ["[1] = 1", "[0 + 1] = 2"], []],
    ["past the items without a number", ["5", "[2] = 20"], []],
  ])("has the table's message: %s", async (_, items, found) => {
    expect(await reportsInBoth("bag.probe", "items", items, "define", BAG)).toEqual(found);
  });

  it("is compared in its own block alone", async () => {
    const nested = (...items: string[]) => reports(BAG + block("bag.probe", "items", items) + SCENE);
    expect(await nested("[1] {", "  [1] = 5", "}", "[2] {", "  [1] = 6", "}")).toEqual([]);
    expect(await nested("[1] {", "  5", "  [1] = 6", "}")).toEqual([asEntry("1")]);
  });

  it("has no message beside an item that is still being written", async () => {
    expect((await reports(BAG + block("bag.probe", "items", ["[1] = 5", "[1] = 6", "[2] = 7 +"]) + SCENE)).filter((report) => report.includes("duplicate"))).toEqual([]);
  });

  it.each<[string, string[], string[]]>([
    ["a block with a property that has no value", ["[1] = 5", "[1] = 6", "[2] = {", "  a =", "}"], []],
    ["a table with a property that has no value", ["[1] = 5", "[1] = 6", "[2] = { a = }"], []],
    ["a nested block with a property that has no value", ["[1] = 5", "[1] = 6", "[2] {", "  a {", "    b =", "  }", "}"], []],
    ["a number that is still being written", ["[1] = 5", "[1] = 6", "[2 +] = 7"], []],
    ["a value with a mistake in it", ["[1] = 5", "[1] = 6", "[2] = f("], []],
    ["a number that is not a constant", ["[1] = 5", "[1] = 6", "[n] = 7"], [atLine("1", 7)]],
  ])("beside %s, has what the table has", async (_, items, found) => {
    const duplicates = async (text: string) => (await reports(lines("store n = 1") + BAG + text + SCENE)).filter((report) => report.includes("duplicate"));
    expect(await duplicates(block("bag.probe", "items", items))).toEqual(found);
    if (!items.some((item) => item.endsWith("{") || item.startsWith("  "))) expect(await duplicates(table("bag.probe", "items", items))).toEqual(found);
  });

  it("has its message where the mistake is outside the block", async () => {
    expect((await reports(BAG + block("bag.probe", "items", ["[1] = 5", "[1] = 6"]) + inScene("& local broken = 1 +"))).filter((report) => report.includes("duplicate"))).toEqual([atLine("1", 6)]);
  });
});

describe("a gap in the numbers of a built-in kind's list (I-4483)", () => {
  it.each<[string, string[], string[]]>([
    ["a number left out at the start", ["[2] = { x = 1 }"], ["2"]],
    ["a number left out between", ["[1] = { x = 1 }", "[3] = { x = 1 }", "[5] = { x = 1 }"], ["3"]],
    ["the first of them out of order", ["[5] = { x = 1 }", "[3] = { x = 1 }", "[1] = { x = 1 }"], ["5"]],
    ["a number left out after an item without one", ["{ x = 1 }", "[3] = { x = 1 }"], ["3"]],
    ["0", ["[0] = { x = 1 }", "[1] = { x = 1 }"], ["0"]],
    ["a negative number", ["{ x = 1 }", "[-1] = { x = 1 }"], ["-1"]],
    ["a fraction", ["{ x = 1 }", "[1.5] = { x = 1 }"], ["1.5"]],
    ["a nil in its place", ["[1] = nil", "[2] = { x = 1 }"], ["2"]],
    ["a nil in its place, with its number in quotes", ['["1"] = nil', "[2] = { x = 1 }"], ["2"]],
    ["the first of a number written twice", ["[2] = { x = 1 }", "[3] = { x = 1 }", "[2] = { x = 2 }"], ["2"]],
    ["one number written twice", ["[2] = { x = 1 }", "[2] = { x = 2 }"], ["2"]],
    ["the item that a number has after a nil", ["[2] = nil", "[3] = { x = 1 }", "[2] = { x = 1 }"], ["3"]],
    ["no gap once every item past it is nil", ["[2] = { x = 1 }", "[2] = nil"], []],
    ["no gap", ["[2] = { x = 1 }", "{ x = 1 }"], []],
    ["no gap once the item past it is nil", ["{ x = 1 }", "[3] = nil"], []],
  ])("has a warning on the first item that breaks the run: %s", async (_, items, found) => {
    expect(gapsIn(await reportsInBoth("shadow.probe", "layers", items))).toEqual(found);
  });

  it.each(["define", "override", "replace"])("has the warning under `%s`", async (keyword) => {
    const before = keyword === "define" ? "" : lines("define shadow.probe {", "  layers = { { x = 5 } }", "}");
    expect(gapsIn(await reportsInBoth("shadow.probe", "layers", ["[2] = { x = 1 }"], keyword, before))).toEqual(["2"]);
    if (keyword === "override") expect(gapsIn(await reportsInBoth("shadow", "layers", ["[2] = { x = 1 }"], keyword))).toEqual(["2"]);
  });

  it("has the warning on a block without `=`, in a nested list and in a list that only the kind's options name", async () => {
    expect(await reports(block("shadow.probe", "layers", ["[2] { x = 1 }"]) + SCENE)).toEqual([`2: ${GAP}`]);
    expect(gapsIn(await reports(lines("define synth.probe {", "  arpeggio {", "    steps {", "      [2] = { tone = 1 }", "    }", "  }", "}") + SCENE))).toEqual(["2"]);
    expect(gapsIn(await reports(lines("define synth.probe {", "  envelope {", "    points {", "      [2] = {}", "    }", "  }", "}") + SCENE))).toEqual(["2"]);
  });

  it("has none where a number or an item is not known", async () => {
    const written = (...items: string[]) => reports(lines("store n = 1") + block("shadow.probe", "layers", items) + SCENE);
    expect(await written("[n] = { x = 1 }", "[2] = { x = 1 }")).toEqual([]);
    expect(gapsIn(await reports(lines("function all()", "  return { x = 1 }, { x = 2 }", "end") + block("shadow.probe", "layers", ["[3] = { x = 1 }", "all()"]) + SCENE))).toEqual([]);
  });

  it("has none in a table with names, which a built-in kind may take in place of a list", async () => {
    const pictured = (item: string) => reportsInBoth("layeredimage.probe", "assets", [item, "[3] = image.portrait"]);
    expect(await pictured("back = image.portrait")).toEqual([]);
    expect(await pictured("[1] = image.portrait")).toEqual([`3: ${GAP}`]);
    expect(gapsIn(await pictured("back = nil"))).toEqual(["3"]);
  });

  it("has none in a kind of the author's own, nor in a list that the author adds to a built-in kind", async () => {
    expect(await reportsInBoth("bag.probe", "items", ["[2] = 1", "[0] = 1", "[-1] = 1", "[1.5] = 1"], "define", BAG)).toEqual([]);
    expect(await reports(lines("override shadow {", '  declare tags = { "a" }', "}", "define shadow.probe {", "  tags {", '    [3] = "b"', "  }", "}") + SCENE)).toEqual([]);
  });

  it("has none where checking is off", async () => {
    expect(await reports(lines("---", "typecheck: nocheck", "---") + block("shadow.probe", "layers", ["[2] = { x = 1 }"]) + SCENE)).toEqual([]);
  });
});

describe("a gap in a list that is given to new (I-4483)", () => {
  const made = (value: string, before = "") => reports(before + inScene(`& local _made = new ${value}`));

  it("has the warning of a definition, once, where the kind has no init", async () => {
    expect(await made("shadow { layers = { [2] = { opacity = 0.5 } } }")).toEqual([`2: ${GAP}`]);
    expect(await made("shadow { layers = { { x = 1 }, [1 + 2] = { x = 1 }, [5] = { x = 1 } } }")).toEqual([`1 + 2: ${GAP}`]);
    expect(await made("shadow { layers = { [-1] = { x = 1 } } }")).toEqual([`-1: ${GAP}`]);
    expect(await made("synth { arpeggio = { steps = { [2] = { tone = 1 } } } }")).toEqual([`2: ${GAP}`]);
    expect(await made("shadow.probe { layers = { [2] = { x = 1 } } }", lines("define shadow.probe {", "  layers = { { x = 5 } }", "}"))).toEqual([`2: ${GAP}`]);
  });

  it("has none in a list that runs from 1, beside a number that is not known, or in a list of the author's own", async () => {
    expect(await made("shadow { layers = { [2] = { x = 1 }, [1] = { x = 1 } } }")).toEqual([]);
    expect(await made("shadow { layers = { [n] = { x = 1 }, [2] = { x = 1 } } }", lines("store n = 1"))).toEqual([]);
    expect(await made("bag { items = { [2] = 1, [0] = 1 } }", BAG)).toEqual([]);
  });

  it("has none where the kind has an init, which reads the table itself", async () => {
    const init = lines("override shadow {", "  function init(self, given)", "    self.layers = {}", "  end", "}");
    expect(gapsIn(await made("shadow { layers = { [2] = { x = 1 } } }", init))).toEqual([]);
  });

  it("has a repeated number reported once", async () => {
    const found = await made("shadow { layers = { [1] = { x = 1 }, [1] = { x = 2 } } }");
    expect(found.filter((report) => report.includes("duplicate"))).toEqual([atLine("1", 2)]);
    expect(gapsIn(found)).toEqual([]);
  });
});

describe("an edit of a definition's numbered items (I-4485)", () => {
  it("gives the messages of a fresh compile", async () => {
    const session = livingSession({ [MAIN]: BAG + block("shadow.probe", "layers", ["{ x = 1 }", "[2] = { x = 2 }"]) + inScene("A coin.") });
    const step = async () => (await session.step()).found;
    expect(await step()).toEqual([]);
    session.edit(MAIN, "[2] =", "[1] =");
    expect(await step()).toEqual([asEntry("1")]);
    session.edit(MAIN, "[1] =", "[3] =");
    expect(await step()).toEqual([`3: ${GAP}`]);
    session.edit(MAIN, "define bag {", "\n\ndefine bag {");
    expect(await step()).toEqual([`3: ${GAP}`]);
    session.edit(MAIN, "[3] =", "[2] =");
    expect(await step()).toEqual([]);
  });

  it("gives the context of a fresh compile", () => {
    const compiler = compilerOf({ [MAIN]: BAG + block("bag.probe", "items", ["[1] = 10", "[2] = 20"]) + SCENE });
    const step = () => {
      const held = heldBy(compiler, "bag", "probe", "items");
      expect(held).toEqual(heldBy(compilerOf({ [MAIN]: textOf(compiler, MAIN) }), "bag", "probe", "items"));
      return held;
    };
    expect(step()).toEqual(everywhere([10, 20]));
    edit(compiler, MAIN, "[2] = 20", "[3] = 20");
    expect(step()).toEqual(everywhere({ "1": 10, "3": 20 }));
    edit(compiler, MAIN, "[1] = 10", "[2] = 10");
    edit(compiler, MAIN, "[3] = 20", "[1] = 20");
    expect(step()).toEqual(everywhere([20, 10]));
  });
});
