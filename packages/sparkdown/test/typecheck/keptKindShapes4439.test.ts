import { beforeEach, describe, expect, test, vi } from "vitest";
import { compileTyped, newTypeChecks, withTypes } from "./compiledTypes";
import { inScene, livingSession, SCENE, STRICT } from "./typeReports";
import { compilerOf, edit, inFunction, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const work = vi.hoisted(() => ({ shapes: [] as string[], keys: 0 }));

vi.mock("../../src/compiler/validators/tables/definitionProperties", async (original) => {
  const actual = await original<typeof import("../../src/compiler/validators/tables/definitionProperties")>();
  return {
    ...actual,
    definitionTypeShape: (...args: Parameters<typeof actual.definitionTypeShape>) => {
      work.shapes.push(args[1]);
      return actual.definitionTypeShape(...args);
    },
  };
});

vi.mock("../../src/analysis-backend/encodeUnitAst", async (original) => {
  const actual = await original<typeof import("../../src/analysis-backend/encodeUnitAst")>();
  return {
    ...actual,
    encodeUnitAst: (...args: Parameters<typeof actual.encodeUnitAst>) => {
      work.keys++;
      return actual.encodeUnitAst(...args);
    },
  };
});

const LIMIT = 240_000;

beforeEach(() => {
  work.shapes = [];
  work.keys = 0;
});

const PLAIN = lines("define plain {}");
const WEAPON = lines("define weapon {", "  power = 1", "}", "define weapon.axe {}");
const ITEM = lines("define item {", "  sharpness = 1", "  stats {", "    luck = 5", "    deep { one = 1 }", "  }", "}", "define item.sword {}");
const reads = (...paths: string[]) => inFunction(...paths.map((path, at) => `local v${at}: number = ${path}`));

type Change = readonly [uri: string, from: string, to: string];

const INPUTS: [string, Record<string, string>, ...Change[]][] = [
  ["the type of the kind's default", { [MAIN]: STRICT + ITEM + reads("item.sword.sharpness") }, [MAIN, "sharpness = 1", 'sharpness = "a"']],
  ["the type of a default in a block, in another file", { [MAIN]: STRICT + reads("item.sword.stats.deep.one"), [OTHER]: ITEM }, [OTHER, "one = 1", "one = true"]],
  ["a property that a definition adds", { [MAIN]: STRICT + ITEM + reads("item.sword.weight") }, [MAIN, "define item.sword {}", "define item.sword { declare weight = 2 }"]],
  ["the definitions of the kind", { [MAIN]: STRICT + ITEM + reads("item.axe.sharpness"), [OTHER]: lines("define item.bow {}") }, [OTHER, "item.bow", "item.axe"]],
  ["a definition more", { [MAIN]: STRICT + ITEM + inFunction("local n: string = item.axe.sharpness"), [OTHER]: lines("define plain.item {}") }, [OTHER, "plain.item", "item.axe"]],
  ["whether a definition declares a name", { [MAIN]: STRICT + ITEM.replace("sword {}", "sword { weight = 2 }") + inFunction("local n: string = item.sword.weight") }, [MAIN, "weight = 2", "declare weight = 2"]],
  ["the parent of a definition", { [MAIN]: STRICT + ITEM + lines("define item.bow { declare weight = 2 }", "define item.axe as sword {}") + reads("item.axe.weight") }, [MAIN, "as sword", "as bow"]],
  ["an open mark", { [MAIN]: STRICT + ITEM + reads("item.sword.stats.grace") }, [MAIN, "    luck = 5", "    ...\n    luck = 5"]],
  ["the type of an open mark", { [MAIN]: STRICT + lines("define item {", "  stats {", "    ...: number", "  }", "}", "define item.sword { stats { grace = 1 } }") + reads("item.sword.stats.grace") }, [MAIN, "...: number", "...: string"]],
  ["a written type", { [MAIN]: STRICT + reads("item.sword.hp"), [OTHER]: lines("define item {", "  hp: number? = nil", "}", "define item.sword {}") }, [OTHER, "hp: number?", "hp: string?"]],
  [
    "the file that a written type stands in",
    { [MAIN]: STRICT + lines("type Size = number") + reads("item.sword.hp") + lines("define item.sword {}"), [OTHER]: lines("type Size = string", "define item {", "  hp: Size = nil :: any", "}") },
    [OTHER, "define item {\n  hp: Size = nil :: any\n}\n", ""],
    [MAIN, "define item.sword {}\n", "define item {\n  hp: Size = nil :: any\n}\ndefine item.sword {}\n"],
  ],
  ["what an override declares", { [MAIN]: STRICT + ITEM + reads("item.sword.heft"), [OTHER]: lines("override item {", "  declare heft = 1", "}") }, [OTHER, "heft = 1", 'heft = "a"']],
  ["an override of another file", { [MAIN]: STRICT + ITEM + reads("item.sword.heft"), [OTHER]: lines("override item {", "  declare heft = 1", "}") }, [OTHER, "declare heft = 1", ""]],
  ["the kind's own value under an override", { [MAIN]: STRICT + ITEM + reads("item.sword.sharpness"), [OTHER]: lines("override item {", "  sharpness = 5", "}") }, [MAIN, "sharpness = 1", 'sharpness = "a"']],
  ["what an override declares under a later one", { [MAIN]: STRICT + ITEM + reads("item.sword.heft"), [OTHER]: lines("override item {", "  declare heft = 1", "}", "override item {", "  heft = 5", "}") }, [OTHER, "declare heft = 1", 'declare heft = "a"']],
  ["a recursive kind that gets types", { [MAIN]: STRICT + lines("define weapon {", '  ["$recursive"] = true', "}", "define weapon.axe {}", "define item {", "  held = weapon.axe", "}", "define item.sword {}") + inFunction("local n: string = item.sword.held") }, [MAIN, '["$recursive"] = true', "power = 1"]],
  ["what an earlier block of the definition holds beside a given table", { [MAIN]: ITEM.replace("one = 1", "one = 1, two = 2") + lines("store given = { deep = { one = 3 } }", "define item.axe {", "  stats { deep = { two = 2 } }", "}", "override item.axe {", "  stats = given", "}") + SCENE }, [MAIN, "stats { deep = { two = 2 } }", "stats { luck = 2 }"]],
  ["whether a block's variable has a value", { [MAIN]: STRICT + lines("store other = 2", "store given = other", "define item {", "  stats {", "    luck = 5", "    call = given", "  }", "}", "define item.sword {}") + inFunction("item.sword.stats = { luck = 1 }") }, [MAIN, "given = other", "given = nil"]],
  ["whether the kind is recursive", { [MAIN]: STRICT + lines("define tree {", "  leaf = 1", "}") + inScene("Got {tree.oka}.") }, [MAIN, "  leaf = 1", '  ["$recursive"] = true\n  leaf = 1']],
  ["whether the kind of a first value has types", { [MAIN]: STRICT + WEAPON + lines("define item {", "  held = weapon.axe", "}", "define item.sword {}") + inFunction("local n: string = item.sword.held") }, [MAIN, "  power = 1", '  ["$recursive"] = true\n  power = 1']],
  ["whether a scene takes the name of that kind", { [MAIN]: STRICT + WEAPON + lines("define item {", "  held = weapon.axe", "}", "define item.sword {}") + inFunction("local n: string = item.sword.held") + lines("scene shop", "  A shop.", "end") }, [MAIN, "scene shop", "scene weapon"]],
  ["the header of a function", { [MAIN]: STRICT + lines("define hero {", "  greet(n: number)", "  end", "}", "define hero.ann {}") + inFunction("hero.ann:greet(1)") }, [MAIN, "n: number", "n: string"]],
  ["another definition's function", { [MAIN]: STRICT + lines("define hero {", "  greet(n: number)", "  end", "}", "define hero.ann {}") + inFunction('hero:greet("a")'), [OTHER]: lines("define hero.bob {}") }, [OTHER, "hero.bob {}", "hero.bob {\n  greet(n: string)\n  end\n}"]],
  ["whether a script gives the property another function", { [MAIN]: STRICT + lines("define hero {", "  greet(n: number)", "  end", "}", "define hero.ann {}") + inFunction('hero.ann:greet("a")'), [OTHER]: inFunction("local other = 1").replace("probe", "swap") }, [OTHER, "local other = 1", "hero.ann.greet = key"]],
  ["the header of an `init`", { [MAIN]: STRICT + lines("define hero {", "  init(n: number)", "  end", "}") + inFunction("local made = new hero(1)") }, [MAIN, "n: number", "n: string"]],
  ["whether a script gives the kind another `init`", { [MAIN]: STRICT + lines("define hero {", "  init(n: number)", "  end", "}") + inFunction('local made = new hero("a")'), [OTHER]: inFunction("local other = 1").replace("probe", "swap") }, [OTHER, "local other = 1", "hero.init = key"]],
  ["the source that names a program file", { [MAIN]: STRICT + lines("define image.portraits {", '  src = "inmemory:///none.png"', "}") + reads("image.portraits.width") }, [MAIN, "none.png", "portrait.png"]],
  ["what a table that is given may leave out", { [MAIN]: ITEM + lines("store given = { luck = 1, deep = { one = 2 } }", "define item.axe {", "  stats = given", "}") + SCENE }, [MAIN, "luck = 1, deep = { one = 2 }", "luck = 1"]],
  ["whether a block holds a value", { [MAIN]: STRICT + lines("define item {", "  stats {", "    luck = 5", "    call = 1", "  }", "}", "define item.sword {}") + inFunction("item.sword.stats = { luck = 1 }") }, [MAIN, "call = 1", "call = nil"]],
];

describe("a kind's type follows every input of its shape (I-4439)", { timeout: LIMIT }, () => {
  test.each(INPUTS)("%s", async (_name, files, ...changes) => {
    const session = livingSession(files);
    const { found: before } = await session.step();
    for (const change of changes) session.edit(...change);
    const { found: after } = await session.step();
    expect(after).not.toEqual(before);
    for (const [uri, from, to] of [...changes].reverse()) if (to !== "" && from !== "") session.edit(uri, to, from);
    if (changes.every(([, , to]) => to !== "")) expect((await session.step()).found).toEqual(before);
  });
});

describe("a kind's type follows the configured definitions (I-4439)", { timeout: LIMIT }, () => {
  test.each([
    ["an optional property", "item.sword.extra", { optionals: { item: { $optional: { extra: 1 } } } }, { optionals: { item: { $optional: { extra: "a" } } } }],
    ["an optional property of one definition", "item.sword.extra", { optionals: { item: { "$optional:sword": { extra: 1 } } } }, { optionals: { item: { "$optional:sword": { extra: "a" } } } }],
    ["the values of a schema", "item.sword.sharpness", { schemas: { item: { $schema: { sharpness: [1, 2] } } } }, { schemas: { item: { $schema: { sharpness: [1, "a"] } } } }],
  ])("%s", async (_name, path, before, after) => {
    const compiler = compilerOf({ [MAIN]: STRICT + ITEM + inFunction(`local n: string = ${path}`) });
    const checks = newTypeChecks();
    const found = async (definitions: object, by = newTypeChecks()) => {
      compiler.configure({ definitions } as never);
      const { program } = await compileTyped(compiler, MAIN, by);
      return (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => code === "TypeMismatch").map(({ message }) => message);
    };
    const first = await found(before, checks);
    expect(first).toHaveLength(1);
    const next = await found(after, checks);
    expect(next).not.toEqual(first);
    expect(next).toEqual(await found(after));
  });
});

const session = (files: Record<string, string>) => {
  const compiler = compilerOf(files);
  const checks = newTypeChecks();
  return {
    edit: (from: string, to: string) => edit(compiler, MAIN, from, to),
    async step() {
      work.shapes = [];
      work.keys = 0;
      const { program } = compiler.compile({ textDocument: { uri: MAIN } });
      const before = { ...work, shapes: [...work.shapes] };
      await withTypes(compiler, program, checks);
      return { before, shapes: work.shapes };
    },
  };
};

describe("the work of an edit (I-4439)", { timeout: LIMIT }, () => {
  test("a shape is written again only where its kind changed, and one without a shape is asked for once", async () => {
    const { edit, step } = session({ [MAIN]: ITEM + WEAPON + PLAIN + reads("item.sword.sharpness", "weapon.axe.power", "plain") + inScene("A coin.", "Got {plain}.") });
    const { shapes } = await step();
    expect(shapes).toEqual([...new Set(shapes)]);
    expect(shapes).toEqual(expect.arrayContaining(["item", "weapon", "plain"]));
    edit("A coin", "A crown");
    expect((await step()).shapes).toEqual([]);
    edit("power = 1", 'power = "a"');
    expect((await step()).shapes).toEqual(["weapon"]);
    edit("function probe", "\n\nfunction probe");
    expect((await step()).shapes).toEqual([]);
    edit("weapon.axe.power", "1");
    expect((await step()).shapes).toEqual([]);
    edit("number = 1", "number = weapon.axe.power");
    expect((await step()).shapes).toEqual(["weapon"]);
  });

  test("the values of definitions are encoded after the compile's answer", async () => {
    const { edit, step } = session({ [MAIN]: lines("store flag = true") + ITEM + lines("define item.axe {", "  stats { luck = flag and 1 or 2 }", "}") + inScene("A coin.", "& local made = new item { sharpness = flag and 1 or 2 }") });
    expect((await step()).before.keys).toBe(0);
    expect(work.keys).toBeGreaterThan(0);
    edit("A coin", "A crown");
    expect((await step()).before.keys).toBe(0);
    expect(work.keys).toBe(2);
  });
});
