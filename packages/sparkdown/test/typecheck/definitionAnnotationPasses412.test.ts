import { describe, expect, test } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { ProgramTypeChecks } from "../../src/typecheck/ProgramTypeChecks";
import { compileTyped, newTypeChecks } from "./compiledTypes";
import { inScene, reports, shown, STRICT, withoutUnused, wrong } from "./typeReports";
import { compilerOf, edit, lines, MAIN, textOf } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MOODS = '"angry" | "calm"';

const fileOf = (name: string) => `inmemory:///${name}.sd`;

const reportsOf = (compiler: SparkdownCompiler, checks: ProgramTypeChecks, uri = MAIN) =>
  compileTyped(compiler, MAIN, checks).then(({ program, stats }) => ({
    found: withoutUnused(program.diagnostics?.[uri]).map((diagnostic) => shown(textOf(compiler, uri), diagnostic)),
    checked: stats!.checkedUnits,
  }));

describe("a type that names a kind has that kind's types (I-412)", { timeout: LIMIT }, () => {
  const hero = lines("define hero {", '  mood: "calm" | "angry" = "calm"', "}", "define hero.ann {", '  mood = "calm"', "}");
  const party = lines("define party {", "  leader: hero = hero.ann", "}", "define party.a {", "  leader = hero.ann", "}");
  const sleepy = inScene('& party.a.leader.mood = "sleepy"');

  test("a kind of the same file, of another file and of the built-ins", async () => {
    const expected = [wrong('"sleepy"', MOODS, '"sleepy"')];
    expect(await reports(STRICT + hero + party + sleepy)).toEqual(expected);
    expect(await reports(STRICT + party + sleepy, { [fileOf("other")]: hero })).toEqual(expected);
    expect(await reports(STRICT + party + sleepy, { [fileOf("a")]: hero })).toEqual(expected);
    const quest = lines("define animation.fade {}", "define quest {", "  anim: animation = animation.fade", "}", "define quest.intro {", "  anim = animation.fade", "}");
    expect(await reports(STRICT + quest + inScene('& quest.intro.anim.timing.fill = "sideways"'))).toEqual([wrong('"sideways"', '"auto" | "backwards" | "both" | "forwards" | "none"', '"sideways"')]);
  });

  test("two kinds that name each other, and a kind that names itself, are followed over four kinds and are free below", async () => {
    const rivals = lines("define hero {", "  hp: number = 1", "  rival: villain = villain.bob", "}", "define villain {", "  size: number = 1", "  target: hero = hero.ann", "}", "define hero.ann {}", "define villain.bob {}");
    const text = STRICT + rivals + inScene('& villain.bob.target.hp = "a"', '& villain.bob.target.rival.size = "b"', '& villain.bob.target.rival.target.hp = "c"', '& villain.bob.target.rival.target.rival.size = "d"');
    expect(await reports(text)).toEqual(['"a"', '"b"', '"c"'].map((value) => wrong(value, "number", "string")));
    const own = lines("define hero {", "  hp: number = 1", "  friend: hero = hero.ann", "}", "define hero.ann {}");
    const friends = STRICT + own + inScene('& hero.ann.friend.hp = "a"', '& hero.ann.friend.friend.hp = "b"', '& hero.ann.friend.friend.friend.hp = "c"', '& hero.ann.friend.friend.friend.friend.hp = "d"');
    expect(await reports(friends)).toEqual(['"a"', '"b"', '"c"'].map((value) => wrong(value, "number", "string")));
  });
});

describe("a chain of kinds over three files (I-412)", { timeout: LIMIT }, () => {
  const heroes = (type: string) => lines("define hero {", `  hp: ${type} = 1`, "}", "define hero.ann {}");
  const parties = lines("define party {", "  leader: hero = hero.ann", "}", "define party.a {}");
  const guilds = lines("define guild {", "  main: party = party.a", "}", "define guild.g {}");
  const scenes = STRICT + inScene('& guild.g.main.leader.hp = "x"');

  test("has the same types whatever the order of the files", async () => {
    const parts = [heroes("number"), parties, guilds];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const order of orders) {
      const files = Object.fromEntries(order.map((part, at) => [fileOf(`${at}part`), parts[part]!]));
      expect(await reports(scenes, files)).toEqual([wrong('"x"', "number", "string")]);
    }
  });

  test("an edit gives the types a new session gives, and checks only the units that use the kinds it changes", async () => {
    const [first, middle, last] = [fileOf("a"), fileOf("b"), fileOf("c")];
    const unrelated = lines("function unrelated()", "  return 1", "end");
    const other = lines("scene other", "  & print(1)", "end", "scene third", "  & hero.ann.hp = 4", "end");
    const files = { [MAIN]: scenes + other, [first]: guilds, [middle]: unrelated + parties, [last]: unrelated.replace("unrelated", "apart") + heroes("number") };
    const compiler = compilerOf(files);
    const checks = newTypeChecks();
    const step = async () => {
      const warm = await reportsOf(compiler, checks);
      const texts = Object.fromEntries(Object.keys(files).map((uri) => [uri, textOf(compiler, uri)]));
      expect(warm.found).toEqual(await reports(texts[MAIN]!, texts));
      return warm;
    };
    const all = await step();
    expect(all.found).toEqual([wrong('"x"', "number", "string")]);

    edit(compiler, last, "return 1", "return 2");
    expect(await step()).toEqual({ found: all.found, checked: 1 });

    edit(compiler, middle, "return 1", "return 2");
    expect(await step()).toEqual({ found: all.found, checked: 1 });

    edit(compiler, last, "hp: number", "hp: string");
    const changed = await step();
    expect(changed.found).toEqual([wrong("4", "string", "number")]);
    expect(changed.checked).toBe(all.checked - 3);

    edit(compiler, middle, "leader: hero", "leader: any");
    const cut = await step();
    expect(cut.found).toEqual([wrong("4", "string", "number")]);
    expect(cut.checked).toBe(all.checked - 6);

    edit(compiler, middle, "leader: any", "leader: hero");
    edit(compiler, last, "hp: string", "hp: number");
    expect((await step()).found).toEqual(all.found);
  });

  test("an edit that changes no type checks one unit, also where a kind names itself", async () => {
    const [own, uses] = [fileOf("own"), inScene('& hero.ann.friend.friend.hp = "x"')];
    const compiler = compilerOf({ [MAIN]: STRICT + uses, [own]: lines("function unrelated()", "  return 1", "end", "define hero {", "  hp: number = 1", "  friend: hero = hero.ann", "}", "define hero.ann {}") });
    const checks = newTypeChecks();
    const { found } = await reportsOf(compiler, checks);
    expect(found).toEqual([wrong('"x"', "number", "string")]);
    edit(compiler, own, "return 1", "return 2");
    expect(await reportsOf(compiler, checks)).toEqual({ found, checked: 1 });
  });

  test("a file whose types are taken away or put back leaves no old type", async () => {
    const compiler = compilerOf({ [MAIN]: scenes, [fileOf("a")]: guilds, [fileOf("b")]: parties, [fileOf("c")]: heroes("number") });
    const checks = newTypeChecks();
    expect((await reportsOf(compiler, checks)).found).toHaveLength(1);
    edit(compiler, fileOf("c"), "hp: number = 1", "hp = nil");
    expect((await reportsOf(compiler, checks)).found).toEqual([]);
    edit(compiler, fileOf("c"), "hp = nil", "hp: boolean = true");
    expect((await reportsOf(compiler, checks)).found).toEqual([wrong('"x"', "boolean", "string")]);
  });
});

describe("a script's write to a block that one definition declares (I-412)", { timeout: LIMIT }, () => {
  test("is held to the types of that block, and to those it adds to a block of its kind", async () => {
    const item = lines("define item {", "  sharpness = 1", "  timing {", "    duration = 1", "  }", "}", "define item.bow {", "  declare stats {", "    range = 10", "  }", "  timing {", "    declare delay = 2", "  }", "}", "define item.sword {}");
    const text = (...body: string[]) => STRICT + item + inScene(...body);
    expect(await reports(text('& item.bow.stats = { range = "far" }', '& item.bow.timing = { delay = "late" }'))).toEqual([wrong('"far"', "number?", "string"), wrong('"late"', "number?", "string")]);
    expect(await reports(text("& item.bow.stats = 5"))).toEqual([wrong("5", "item.stats", "number")]);
    expect(await reports(text("& item.bow.stats = { range = 3 }", "& item.bow.timing = { delay = 1, duration = 2 }", "& item.sword.timing = { duration = 2 }"))).toEqual([]);
  });
});
