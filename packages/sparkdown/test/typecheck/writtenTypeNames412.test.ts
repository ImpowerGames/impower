import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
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

  test("a type that names a kind says nothing", async () => {
    expect(await block("{ leader: hero }", "{ leader = hero.ann }")("& print(item.sword.block.leader.helth)")).toEqual([]);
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
