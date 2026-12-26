import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { METHOD_DISPATCH } from "../../src/ts-vm/MethodDispatch";
import { ObjectValue } from "../../src/ts-vm/Value";
import type { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, reports, shown, STRICT, withoutUnused } from "./typeReports";
import { compilerOf, edit, lines, MAIN, OTHER, textOf } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = [STRICT, ""];

const missing = (key: string, name: string, meant?: string) => `${key}: Key \`${key}\` not found in table \`${name}\`${meant ? `. Did you mean \`${meant}\`?` : ""}`;
const added = (key: string, owner: string, meant?: string) => `${key}: Cannot add property \`${key}\` to ${owner}${meant ? `. Did you mean \`${meant}\`?` : ""}`;

describe("a misspelt name in a built-in block or list with a written type (I-412)", { timeout: LIMIT }, () => {
  const definitions = lines("define synth.hum {}", "define gradient.g {}", "define graphic.drawn {}", "define shadow.soft {}");

  test.each<[string, string, string, string | undefined]>([
    ["synth.hum.vibrato", "raet", "hum", "rate"],
    ["synth.hum.tremolo", "raet", "hum", "rate"],
    ["synth.hum.ring", "raet", "hum", "rate"],
    ["synth.hum.wahwah", "raet", "hum", "rate"],
    ["synth.hum.arpeggio.steps[1]", "raet", "hum", undefined],
    ["gradient.g.stops[1]", "colr", "g", "color"],
    ["graphic.drawn.shapes[1]", "colr", "drawn", undefined],
    ["shadow.soft.layers[1]", "blurr", "soft", "blur"],
  ])("`%s` has no `%s`, read or written, in either mode", async (block, key, name, meant) => {
    for (const mode of MODES) {
      const kind = block.slice(0, block.indexOf("."));
      const text = mode + definitions + inScene(`& print(${block}.${key})`, `& ${block}.${key} = 2`);
      expect(await reports(text)).toEqual([missing(key, name, meant), added(key, `${kind} \`${name}\``, meant)]);
    }
  });

  test("a name that the type has is no mistake", async () => {
    const text = definitions + lines("define layeredimage.l {}") + inScene("& print(synth.hum.vibrato.rate)", "& synth.hum.vibrato.rate = 2", "& print(gradient.g.stops[1].color)", "& print(layeredimage.l.assets.face)");
    expect(await reports(text)).toEqual([]);
  });
});

describe("a block with a written type has the names of the type and of its value (I-412)", { timeout: LIMIT }, () => {
  const TYPES = lines(
    "type Timing = { duration: number, delay: number? }",
    "type Pace = { duration: number, speed: number? }",
    "type Bag = { [string]: number }",
    "type Step = { x: number, y: number? }",
    "type Box<T> = { value: T, extra: T? }",
    "type Tree = { size: number, left: Tree? }",
  );
  const names = async (found: Promise<string[]>) => (await found).filter((report) => /: (?:Key|Cannot add) /.test(report));
  const block = (type: string, value: string) => (...body: string[]) =>
    reports(TYPES + lines("define hero {", "  health = 1", "}", "define hero.ann {}", "define item {", `  block: ${type} = ${value}`, "}", "define item.sword {}") + inScene(...body));

  test("a name that only the type gives is no mistake, read or written", async () => {
    const timing = block("Timing", "{ duration = 1, decay = 2 }");
    expect(await timing("& print(item.sword.block.delay)", "& item.sword.block.delay = 3")).toEqual([]);
    expect(await block("Bag", "{ coins = 1 }")("& print(item.sword.block.gems)", "& item.sword.block.gems = 3")).toEqual([]);
  });

  test("a misspelt name is meant to be the closest name of both", async () => {
    const timing = block("Timing", "{ duration = 1, decay = 2 }");
    expect(await timing("& print(item.sword.block.dely)", "& item.sword.block.dely = 3")).toEqual([missing("dely", "sword", "delay"), added("dely", "item `sword`", "delay")]);
    expect(await timing("& print(item.sword.block.durration)")).toEqual([missing("durration", "sword", "duration")]);
  });

  test.each<[string, string, string, string]>([
    ["an optional table", "Timing?", "{ duration = 1 }", "delay"],
    ["two closed tables", "Timing | Pace", "{ duration = 1, delay = 2 }", "speed"],
    ["two tables joined", "Timing & Pace", "{ duration = 1 }", "speed"],
    ["a table or a word", 'Timing | "none"', "{ duration = 1 }", "delay"],
    ["a type with an argument", "Box<number>", "{ value = 1 }", "extra"],
    ["a table written in place", "{ duration: number, delay: number? }", "{ duration = 1 }", "delay"],
  ])("%s, `%s`, is closed", async (_, type, value, known) => {
    expect(await names(block(type, value)(`& print(item.sword.block.${known})`, "& print(item.sword.block.zzz)"))).toEqual([missing("zzz", "sword")]);
  });

  test.each([
    ["Timing | { [string]: number }", "{ duration = 1 }"],
    ["{ Timing } | { [string]: Timing }", "{ { duration = 1 } }"],
    ["any", "{ duration = 1 }"],
  ])("`%s` takes any name", async (type, value) => {
    expect(await names(block(type, value)("& print(item.sword.block.zzz)", "& item.sword.block.zzz = nil"))).toEqual([]);
  });

  test("the items of a list have the names of the items' type", async () => {
    const steps = block("{ Step }", "{ { x = 1 } }");
    expect(await steps("& print(item.sword.block[1].y)", "& print(item.sword.block[1].z)")).toEqual([missing("z", "sword")]);
    const nested = block("{ { Step } }", "{ { { x = 1 } } }");
    expect(await nested("& print(item.sword.block[1][1].y)", "& print(item.sword.block[1][1].zed)")).toEqual([missing("zed", "sword")]);
  });

  test("a block inside it has the names that the type gives there", async () => {
    const outer = block("{ inner: { a: number, b: number? }, free: any }", "{ inner = { a = 1 }, free = { c = 1 } }");
    expect(await outer("& print(item.sword.block.inner.b)", "& print(item.sword.block.inner.cc)", "& print(item.sword.block.free.dd)")).toEqual([missing("cc", "sword")]);
  });

  test("a list or a table that a built-in kind's default does not hold", async () => {
    for (const mode of MODES) {
      const text = mode + lines("define morph.m {}") + inScene("& print(morph.m.clips[1].targest)", "& print(morph.m.clips[1].targets)", "& print(morph.m.paints[1].stat)");
      expect(await names(reports(text))).toEqual([missing("targest", "m", "targets"), missing("stat", "m", "state")]);
    }
  });

  test.each<[string, string, string, string]>([
    ["a table that only the type has", "{ inner: Timing, more: Timing? }", "{ inner = { duration = 1 } }", "block.more"],
    ["a table whose default is `nil`", "Timing?", "nil", "block"],
    ["the items of an empty list", "{ Timing }", "{}", "block[1]"],
  ])("%s has the names of the type", async (_, type, value, place) => {
    const uses = [`& print(item.sword.${place}.delay)`, `& print(item.sword.${place}.dely)`, `& item.sword.${place}.dely = 1`];
    expect(await names(block(type, value)(...uses))).toEqual([missing("dely", "sword", "delay"), added("dely", "item `sword`", "delay")]);
  });

  test("a type that contains itself is followed once", async () => {
    const tree = block("Tree", "{ size = 1 }");
    expect(await tree("& print(item.sword.block.left.size)", "& print(item.sword.block.left.siz)", "& print(item.sword.block.left.left.siz)")).toEqual([missing("siz", "sword", "size")]);
  });

  test("an empty list of plain values takes any item", async () => {
    expect(await block("{ number }", "{}")("& print(item.sword.block[1])", "& item.sword.block[1] = 2", "& item.sword.block[2] = 3")).toEqual([]);
  });

  test("a table or a word has the string functions to read, not to write, and none is suggested", async () => {
    const timing = block('Timing | "none"', "{ duration = 1 }");
    expect(await timing("& print(item.sword.block:upper())", "& print(item.sword.block.upper)", "& print(item.sword.block.uper)")).toEqual([missing("uper", "sword")]);
    expect(await timing("& item.sword.block.upper = 1")).toEqual([added("upper", "item `sword`")]);
  });

  test("a type that names a kind says nothing", async () => {
    expect(await block("{ leader: hero }", "{ leader = hero.ann }")("& print(item.sword.block.leader.helth)")).toEqual([]);
  });
});

describe("the methods of a table in a definition (I-412)", { timeout: LIMIT }, () => {
  const takesTable = (name: string): boolean => {
    try {
      METHOD_DISPATCH[name]!([new ObjectValue(new Map())]);
    } catch (error) {
      return !String(error).includes("expected receiver to be a string");
    }
    return true;
  };
  const kind = lines("define item {", "  tags: { number } = {}", '  names = { "a" }', "  none = {}", "}", "define item.sword {}");

  test.each(MODES)("a call of each method that the story gives a table is no mistake, and of any other is one", async (mode) => {
    const methods = Object.keys(METHOD_DISPATCH);
    const others = methods.filter((name) => !takesTable(name));
    expect(others).toContain("upper");
    expect(others).not.toContain("find");
    const calls = methods.map((name) => `& item.sword.tags:${name}()`);
    expect(await reports(mode + kind + inScene(...calls))).toEqual(others.map((name) => missing(name, "sword")));
  });

  test.each(MODES)("a list with items and one without have them, but only for a call", async (mode) => {
    expect(await reports(mode + kind + inScene('& print(item.sword.names:find("a"))', "& print(item.sword.none:len())"))).toEqual([]);
    expect(await reports(mode + kind + inScene("& print(item.sword.tags.find)", "& item.sword.tags.find = 1", "& print(item.sword.tags:fnd(1))"))).toEqual([
      missing("find", "sword"),
      added("find", "item `sword`"),
      missing("fnd", "sword"),
    ]);
  });
});

describe("the methods of any other table (I-4417)", { timeout: LIMIT }, () => {
  const key = (written: string, name: string, table: string) => `${written}: Key '${name}' not found in table '${table}'`;
  const CALLS = ["find(1)", "len()", "insert(2)", "sort()"];

  test.each<[string, (call: string) => string]>([
    ["a local list in a scene", (call) => inScene("& local t = { 1 }", `& print(t:${call})`)],
    ["a local list in a story line", (call) => inScene("& local t = { 1 }", `Value {t:${call}}.`)],
    ["a local list in a function", (call) => lines("function total()", "  local t = { 1 }", `  return t:${call}`, "end") + inScene("& print(total())")],
    ["a table with a named field", (call) => inScene("& local t = { a = 1 }", `& print(t:${call})`)],
    ["one of two lists", (call) => inScene("& local t: { number } | { string } = { 1 }", `& print(t:${call})`)],
    ["a table with a metatable", (call) => inScene("& local t = setmetatable({ a = 1 }, { __index = { b = 2 } })", `& print(t:${call})`)],
    ["a parameter", (call) => lines("function total(items: { number })", `  return items:${call}`, "end") + inScene("& print(total({ 1 }))")],
  ])("%s has them in either mode", async (_, script) => {
    for (const mode of MODES) for (const call of CALLS) expect(await reports(mode + script(call))).toEqual([]);
  });

  test("two tables joined have them, as a local, a property and in the story's text", async () => {
    const pair = lines("type Pair = { a: number } & { b: number }", "define item {", "  p: Pair = { a = 1, b = 2 }", "}", "define item.sword {}");
    const uses = CALLS.flatMap((call) => [`& print(t:${call})`, `& print(item.sword.p:${call})`]);
    const text = pair + inScene("& local t: Pair = { a = 1, b = 2 }", ...uses, "Pair {t:len()} {item.sword.p:len()}.");
    for (const mode of MODES) expect(await reports(mode + text)).toEqual([]);
    expect(await reports(STRICT + pair + inScene("& local t: Pair = { a = 1, b = 2 }", "& print(t:fnd(1))"))).toHaveLength(1);
  });

  test("the name of a string's method written on a table or a word is one mistake", async () => {
    const kind = lines("type Timing = { duration: number, delay: number? }", "define item {", '  block: Timing | "none" = { duration = 1 }', "}", "define item.sword {}");
    for (const mode of MODES) expect(await reports(mode + kind + inScene("& item.sword.block.upper = 1"))).toEqual([added("upper", "item `sword`")]);
  });

  test("a misspelt one, and one that is read without a call, are still reported in `strict`", async () => {
    const list = (...uses: string[]) => inScene("& local t = { 1 }", ...uses);
    expect(await reports(STRICT + list("& print(t:fnd(1))", "& print(t.find)", "Value {t:fnd(1)}."))).toEqual([
      key("t:fnd", "fnd", "{number}"),
      key("t.find", "find", "{number}"),
      key("t:fnd", "fnd", "{number}"),
    ]);
    expect(await reports(list("& print(t:fnd(1))", "& print(t.find)"))).toEqual([]);
  });

  test("a value that is no table does not have them, and a table's own field keeps its type", async () => {
    const said = async (...body: string[]) => (await reports(STRICT + inScene(...body))).join(" / ");
    expect(await said("& local n = 1", "& print(n:len())")).toContain("n:len: Type 'number' does not have key 'len'");
    expect(await said("& local b = true", "& print(b:len())")).toContain("b:len: Type 'boolean' does not have key 'len'");
    expect(await said("& local m: { number }? = nil", "& print(m:len())")).toContain("could be nil");
    expect(await said("& local own = { len = 1 }", "& print(own:len())")).toContain("Cannot call a value of type number");
  });
});

describe("in `strict` (I-412)", { timeout: LIMIT }, () => {
  test("one message for each mistake, and Luau's own where the names are known to be free", async () => {
    const kind = STRICT + lines("type Timing = { duration: number, delay: number? }", "define item {", "  block: Timing = { duration = 1 }", "  blocks {", "    ...: Timing", "  }", "}", "define item.sword {", "  blocks {", "    more = { duration = 1 }", "  }", "}");
    const names = inScene("& print(item.sword.block.dely)", "& item.sword.block.dely = 1", "& print(item.sword.block.delay)", "& print(item.sword.blocks.more.dely)");
    expect(await reports(kind + names)).toEqual([
      "item.sword.blocks.more.dely: Key 'dely' not found in table 'Timing'",
      missing("dely", "sword", "delay"),
      added("dely", "item `sword`", "delay"),
    ]);
  });
});

describe("an edit of a written type in another file (I-412)", { timeout: LIMIT }, () => {
  const kind = lines("function unrelated()", "  return 1", "end", "type Timing = { duration: number, delay: number? }", "define item {", "  block: Timing = { duration = 1 }", "}", "define item.sword {}");
  const uses = inScene("& print(item.sword.block.delay)") + lines("scene other", "  & print(1)", "end");

  const reportsOf = async (compiler: SparkdownCompiler, checks: ProgramTypeChecks) => {
    const { program, stats } = await compileTyped(compiler, MAIN, checks);
    return { found: withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => shown(textOf(compiler, MAIN), diagnostic)), checked: stats!.checkedUnits };
  };

  test.each(MODES)("gives the names a new session gives, and checks only what uses them", async (mode) => {
    const compiler = compilerOf({ [MAIN]: mode + uses, [OTHER]: kind });
    const checks = newTypeChecks();
    const step = async () => {
      const warm = await reportsOf(compiler, checks);
      expect(warm.found).toEqual(await reports(textOf(compiler, MAIN), { [OTHER]: textOf(compiler, OTHER) }));
      return warm;
    };
    const all = await step();
    expect(all.found).toEqual([]);

    edit(compiler, OTHER, "delay: number?", "speed: number?");
    const renamed = await step();
    expect(renamed.found).toEqual([missing("delay", "sword")]);
    expect(renamed.checked).toBeLessThan(all.checked);

    edit(compiler, OTHER, "return 1", "return 2");
    expect(await step()).toEqual({ found: renamed.found, checked: 1 });

    edit(compiler, OTHER, "speed: number?", "[string]: number");
    expect((await step()).found).toEqual([]);

    edit(compiler, OTHER, "[string]: number", "delay: number?");
    expect((await step()).found).toEqual([]);
  });
});
