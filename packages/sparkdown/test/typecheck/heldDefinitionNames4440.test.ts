import { describe, expect, test } from "vitest";
import { coded, reportText } from "../reportText";
import { compileTyped } from "./compiledTypes";
import { askType, sparkdownCompletions } from "./luauCompletions";
import { inScene, livingSession, reports, STRICT, withoutUnused, written, wrong } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = ["", STRICT];

const missing = (key: string, table: string, suggestion = "") => `${key}: Key \`${key}\` not found in table \`${table}\`${suggestion && `. Did you mean \`${suggestion}\`?`}`;
const added = (key: string, owner: string, suggestion = "") => `${key}: Cannot add property \`${key}\` to ${owner}${suggestion && `. Did you mean \`${suggestion}\`?`}`;

const HERO = lines("define hero {", "  health = 3", "}", "define hero.ann {", "  declare bow = 1", "}", "define hero.bob {}");
const FOE = lines("define foe {", "  size = 1", "}", "define foe.rat {}");
const WEAPON = lines("define weapon {", "  power = 3", "  grip {", "    length = 1", "  }", "}", "define weapon.axe {", "  declare blade = 2", "}", "define weapon.bow {}");
const item = (...body: string[]) => lines("define item {", ...body.map((line) => `  ${line}`), "}", "define item.sword {}");

const inBothModes = async (text: string, expected: readonly string[], files: Record<string, string> = {}) => {
  for (const mode of MODES) expect(await reports(mode + text, files), mode).toEqual(expected);
};

describe("a name read or written through a property that holds a definition (I-4440)", { timeout: LIMIT }, () => {
  describe.each([
    ["with a written type", "leader: hero = hero.ann"],
    ["without one", "leader = hero.ann"],
  ])("%s", (_, leader) => {
    const story = HERO + item(leader);
    const misspelt = missing("helth", "hero", "health");

    test.each([
      ["a story line", inScene("Got {item.sword.leader.helth}.")],
      ["an `&` line", inScene("& local v = item.sword.leader.helth", "Got {v}.")],
      ["a function", lines("function probe()", "  return item.sword.leader.helth", "end") + inScene("Got {probe()}.")],
      ["an option", inScene("choose", "  * Ask {item.sword.leader.helth}", "    Asked.", "end")],
      ["a condition", inScene("if item.sword.leader.helth then", "  Yes.", "end")],
      ["a local", inScene("& local l = item.sword.leader", "Got {l.helth}.")],
      ["a loop", inScene("for _, l in { item.sword.leader } do", "  Got {l.helth}.", "end")],
      ["a new one", inScene("& local made = new item.sword()", "Got {made.leader.helth}.")],
      ["brackets", inScene('Got {item.sword["leader"].helth}.')],
      ["a definition's function", lines("define item.axe {", "  function go()", "    return item.sword.leader.helth", "  end", "}") + inScene("Axe.")],
    ])("is reported in %s", async (_place, text) => {
      await inBothModes(story + text, [misspelt]);
    });

    test("is reported once at a write, and a right name never is", async () => {
      await inBothModes(story + inScene("& item.sword.leader.helth = 5"), [added("helth", "hero", "health")]);
      await inBothModes(story + inScene("& item.sword.leader.helth += 5"), [added("helth", "hero", "health")]);
      await inBothModes(story + inScene("& item.sword.leader.health = 5", "Got {item.sword.leader.health}."), []);
    });

    test.each([
      ["its own test", inScene("if item.sword.leader then", "  Got {item.sword.leader.helth}, {item.sword.leader.health}, {item.sword.leader.bow}.", "end")],
      ["an early return", lines("function probe()", "  if not item.sword.leader then return end", "  print(item.sword.leader.helth, item.sword.leader.health)", "end") + inScene("Hi.")],
      ["an `and`", inScene("Got {item.sword.leader and item.sword.leader.helth}.")],
      ["a loop's test", lines("function probe()", "  while item.sword.leader do", "    print(item.sword.leader.helth, item.sword.leader.health)", "    break", "  end", "end") + inScene("Hi.")],
      ["a comparison", inScene("if item.sword.leader == hero.ann then", "  Got {item.sword.leader.helth}, {item.sword.leader.health}.", "end")],
      ["a test of another property", inScene("if item.sword.power then", "  Got {item.sword.leader.helth}, {item.sword.leader.health}.", "end")],
      ["two tests", inScene("if item.sword.leader then", "  if item.sword.power then", "    Got {item.sword.leader.helth}, {item.sword.leader.health}.", "  end", "end")],
      ["a test of a local", inScene("& local l = item.sword.leader", "if l then", "  Got {l.helth}, {l.health}.", "end")],
      ["a test through a local", inScene("& local s = item.sword", "if s.leader then", "  Got {s.leader.helth}, {s.leader.health}.", "end")],
    ])("is reported once inside %s, and a right name is not", async (_place, text) => {
      await inBothModes(HERO + item("power = 1", leader) + text, [misspelt]);
      const optional = item("power = 1", leader.replace(": hero", ": hero?"));
      expect(await reports(HERO + optional + text)).toEqual([misspelt]);
    });

    test("is not reported where one definition of the kind has it", async () => {
      await inBothModes(story + inScene("Got {item.sword.leader.bow}."), []);
    });

    test("a function of the kind is called through it: a right call is silent, a wrong one is reported once", async () => {
      const kinds = lines("define hero {", "  health = 3", "  function greet(name: string)", "    return name", "  end", "}", "define hero.ann {}", "define hero.bob {", "  function greet(name: string)", '    return "bob"', "  end", "}");
      const story = kinds + item(leader);
      await inBothModes(story + inScene("& local l = item.sword.leader", 'Got {item.sword.leader:greet("a")}, {l:greet("b")}, {l.greet(l, "c")}.'), []);
      const text = story + inScene('One {item.sword.leader:gret("a")}.', 'Two {item.sword.leader:greet("a", "b")}.', "Three {item.sword.leader:greet(1)}.");
      expect(await reports(text)).toEqual([missing("gret", "hero", "greet")]);
      const { program } = await compileTyped(compilerOf({ [MAIN]: STRICT + text }), MAIN);
      const found = withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => `${written(STRICT + text, diagnostic)}: ${reportText(diagnostic)}`);
      expect(found.sort()).toEqual([wrong("1", "string", "number"), missing("gret", "hero", "greet"), `item.sword.leader:greet: ${coded("wrong-argument-count-one", { called: "greet", given: 2 })}`].sort());
    });

    test("has the kind's properties in the list after it, and the kind as the type of what holds it", async () => {
      for (const mode of MODES) {
        const { context, entries } = await sparkdownCompletions(mode + story + inScene("Got {item.sword.leader.¦}."));
        expect([context, Object.keys(entries)], mode).toEqual(["property", ["health"]]);
        expect(await askType(mode + story + inScene("Got {item.sword.¦leader.health}.")), mode).toMatchObject({ status: "ok", type: "hero" });
        expect(await askType(mode + story + inScene("Got {item.sword.leader.¦health}.")), mode).toMatchObject({ status: "ok", type: "number" });
      }
    });

    test("has the type of the kind's property", async () => {
      const text = story + inScene('& item.sword.leader.health = "x"', "& local n: string = item.sword.leader.health");
      expect(await reports(text)).toEqual([]);
      expect(await reports(STRICT + text)).toEqual([wrong('"x"', "number", "string"), wrong("item.sword.leader.health", "string", "number")]);
    });

    test("a definition of another kind and a text are reported, in a define, an override and a replace", async () => {
      const text = (block: string) => HERO + FOE + item(leader) + lines(block, "  leader = foe.rat", "}") + inScene("Sword.");
      for (const block of ["define item.axe {", "override item.sword {", "replace item.sword {"]) await inBothModes(text(block), [wrong("foe.rat", "hero", "foe")]);
      const [found, ...others] = await reports(story + lines("define item.axe {", '  leader = "bob"', "}") + inScene("Axe."));
      expect(found).toMatch(/^"bob": Expected this to be 'hero', but got 'string'/);
      expect(others).toEqual([]);
      await inBothModes(story + lines("define hero.cid as ann {}", "define item.axe {", "  leader = hero.cid", "}") + inScene("Axe."), []);
    });

    test("a name that a block adds to the held definition is known there", async () => {
      const text = story + lines("define item.axe {", "  leader {", "    declare luck = 2", "    declare charm { size = 1 }", "  }", "}", "define item.pike as axe {}");
      await inBothModes(text + inScene("Got {item.axe.leader.luck}, {item.pike.leader.charm.size}, {item.axe.leader.health}."), []);
      await inBothModes(text + inScene("Got {item.pike.leader.helth}."), [missing("helth", "hero", "health")]);
    });

    test("a table given to it is held to the kind, one written in place only in the fields it names", async () => {
      const kinds = lines("define hero {", "  health = 3", '  name = "a"', "  grip { length = 1, colour = 1 }", "}", "define hero.ann {}");
      const text = (before: string, given: string) => kinds + before + item(leader) + lines("define item.axe {", `  ${given}`, "}") + inScene("Got {item.axe.leader.health}.");
      const whole = (health: string) => lines(`store mine = { health = ${health}, name = "b", grip = { length = 1, colour = 2 } }`);
      for (const [before, given] of [["", "leader = { health = 2 }"], ["", "leader { grip { length = 3 } }"], [whole("2"), "leader = mine"]] as const) await inBothModes(text(before, given), []);
      await inBothModes(text("", 'leader { grip { length = "x" } }'), [wrong('"x"', "number", "string")]);
      await inBothModes(text(lines("store mine = { health = 2 }"), "leader = mine"), [wrong("mine", "hero", "{ health: number }")]);
      expect(await reports(text(whole('"x"'), "leader = mine"))).toEqual([expect.stringMatching(/^mine: Expected this to be 'hero', but got '.*health: string/)]);
    });

    test("a table given to it is held to the lists, the blocks and the held definitions of the kind as well", async () => {
      const kinds = lines("define weapon {", '  name = "sword"', "}", "define weapon.axe {}", "define hero {", "  health = 3", "  items = { { name = \"a\" } }", "  arm = weapon.axe", "  spare: { weapon } = { weapon.axe }", "}", "define hero.ann {}");
      const text = (name: string, arm: string, spare: string) => kinds + lines(`store mine = { health = 2, items = { { name = ${name} } }, arm = { name = ${arm} }, spare = { { name = ${spare} } } }`) + item(leader) + lines("define item.axe {", "  leader = mine", "}") + inScene("Got {item.axe.leader.health}.");
      await inBothModes(text('"b"', '"c"', '"d"'), []);
      for (const [name, arm, spare, given] of [["1", '"c"', '"d"', "items: {{ name: number }}"], ['"b"', "1", '"d"', "arm: { name: number }"], ['"b"', '"c"', "1", "spare: {{ name: number }}"]] as const) {
        const found = await reports(text(name, arm, spare));
        expect(found).toEqual([expect.stringMatching(/^mine: Expected this to be 'hero', but got '/)]);
        expect(found).toEqual([expect.stringContaining(given)]);
      }
    });

    test("`nocheck` reports none", async () => {
      expect(await reports(lines("---", "typecheck: nocheck", "---") + story + inScene("Got {item.sword.leader.helth}."))).toEqual([]);
    });
  });

  test("kinds that name each other, or themselves, are followed as far as a path goes", async () => {
    for (const [friend, home, owner] of [[": hero", ": place", ": hero"], ["", "", ""]]) {
      const kinds = lines("define hero {", "  health = 1", `  friend${friend} = hero.bob`, `  home${home} = place.town`, "}", "define hero.bob {}", "define place {", `  owner${owner} = hero.bob`, "  size = 1", "}", "define place.town {}");
      const [far, round] = ["hero.bob.friend.friend.friend.friend.friend.friend", "hero.bob.home.owner.home.owner.home.owner.home"];
      await inBothModes(kinds + inScene(`Got {${far}.health}, {${round}.size}.`), []);
      await inBothModes(kinds + inScene(`Got {${far}.zz}, {${round}.zz}.`), [missing("zz", "hero"), missing("zz", "place")]);
    }
  });

  test("kinds with thousands of properties that name each other are checked", async () => {
    const at = Array.from({ length: 40 }, (_, i) => i);
    const kinds = at.map((i) => lines(`define k${i} {`, ...Array.from({ length: 90 }, (_, j) => `  p${j} = ${j}`), `  near = k${(i + 1) % 40}.one`, `  far = k${(i + 7) % 40}.one`, "}", `define k${i}.one {}`)).join("");
    await inBothModes(kinds + inScene("& k0.one.near.p1 = 5", "Got {k0.one.zz}, {k0.one.near.far.zz}, {k0.one.near.far.p5}."), [missing("zz", "one"), missing("zz", "k8")]);
  });

  test("a written type that holds a kind in a list, a table, an open level or a path has its names", async () => {
    const typed = item(
      "list: { hero } = { hero.ann }",
      "pair: { lead: hero } = { lead = hero.ann }",
      "map: { [string]: hero } = { a = hero.ann }",
      "one: typeof(hero.ann) = hero.ann",
      "party {",
      "  ...: hero",
      "  first = hero.ann",
      "}",
    );
    const read = (key: string) => inScene(...["list[1]", "pair.lead", "map.a", "one", "party.first"].map((path) => `Got {item.sword.${path}.${key}}.`));
    await inBothModes(HERO + typed + read("health"), []);
    await inBothModes(HERO + typed + inScene("Got {item.sword.map.b.zz}."), []);
    await inBothModes(HERO + typed + read("zz"), [missing("zz", "hero"), missing("zz", "hero"), missing("zz", "hero"), missing("zz", "ann"), missing("zz", "hero")]);
  });

  test("a union has the names of each of its parts, and an optional kind those of the kind", async () => {
    const typed = HERO + FOE + item("either: hero | foe = hero.ann", "words: hero | string = hero.ann", "maybe: hero? = hero.ann");
    expect(await reports(typed + inScene("Got {item.sword.either.health}, {item.sword.either.size}, {item.sword.either.bow}, {item.sword.words.health}, {item.sword.words.len}, {item.sword.maybe.health}."))).toEqual([]);
    expect(await reports(typed + inScene("Got {item.sword.either.helth}, {item.sword.words.helth}, {item.sword.maybe.helth}."))).toEqual([
      missing("helth", "hero | foe", "health"),
      missing("helth", "hero", "health"),
      missing("helth", "hero", "health"),
    ]);
    expect(await reports(STRICT + typed + inScene("Got {item.sword.either.helth}, {item.sword.either.bow}."))).toEqual([missing("helth", "hero | foe", "health")]);
    await inBothModes(typed + inScene("& item.sword.either.helth = 1"), [added("helth", "hero | foe", "health")]);
  });

  describe("what only one definition of a kind declares is known", () => {
    const bags = lines("define bag {", "  size = 1", "  grip { length = 1 }", "}", "define bag.big {", "  ...", "}", "define bag.small {", "  grip { ...", "  }", "}");
    const over = (property: string) => lines("define item.axe {", `  ${property} { declare luck = 2 }`, "}");

    test("an open mark, in a union and under a block, read or written", async () => {
      const text = bags + HERO + item("plain = bag.big", "either: bag | hero = bag.big") + over("plain");
      await inBothModes(text + inScene("Got {item.sword.plain.zz}, {item.sword.either.zz}, {item.axe.plain.zz}.", "& item.sword.either.zz = 1", "& item.axe.plain.zz = 1"), []);
    });

    test("a property and one in a block, in a union and under a block, read or written", async () => {
      const kinds = lines("define tool {", "  grip { length = 1 }", "}", "define tool.saw {", "  grip { declare colour = 1 }", "  declare pet = foe.rat", "}") + FOE + HERO;
      const text = kinds + item("plain = tool.saw", "either: tool | hero = tool.saw") + over("plain");
      const paths = ["item.sword.plain", "item.sword.either", "item.axe.plain"];
      const reads = (paths: readonly string[]) => inScene(...paths.map((path) => `Got {${path}.grip.colour}, {${path}.pet.size}.`));
      expect(await reports(text + reads(paths))).toEqual([]);
      await inBothModes(text + reads(paths.filter((path) => path !== "item.sword.either")), []);
      await inBothModes(text + inScene(...paths.flatMap((path) => [`& ${path}.pet = foe.rat`])), []);
      expect(await reports(text + inScene(...paths.map((path) => `Got {${path}.pet.sizz}.`)))).toEqual(Array(3).fill(missing("sizz", "foe", "size")));
    });

    test.each([
      ["two written types", "declare extra: Near = { x = 1 }"],
      ["a written type and none", "declare extra { x = 1 }"],
    ])("a block that two definitions declare with %s, and no other name", async (_, first) => {
      const kinds = lines("type Near = { x: number }", "type Far = { y: number, z: number? }", "define hero {", "  health = 3", "}", "define hero.ann {", `  ${first}`, "}", "define hero.bob {", "  declare extra: Far = { y = 2 }", "}");
      await inBothModes(kinds + item("leader: hero = hero.ann") + inScene("Got {item.sword.leader.extra.x}, {item.sword.leader.extra.y}, {item.sword.leader.extra.z}."), []);
      await inBothModes(kinds + item("leader: hero = hero.ann") + inScene("Got {item.sword.leader.extra.zz}."), [missing("zz", "hero")]);
    });

    test("a block over a property that names its own kind", async () => {
      const kinds = lines("define hero {", "  health = 1", "  friend = hero.bob", "}", "define hero.bob {}", "define hero.ann {", "  friend { declare luck = 2 }", "}");
      await inBothModes(kinds + item("leader = hero.ann") + inScene("Got {hero.ann.friend.luck}, {hero.ann.friend.friend.health}, {item.sword.leader.friend.luck}, {item.sword.leader.friend.friend.friend.health}."), []);
      await inBothModes(kinds + item("leader = hero.ann") + inScene("Got {hero.ann.friend.zz}, {item.sword.leader.friend.zz}."), [missing("zz", "hero"), missing("zz", "hero")]);
    });
  });

  describe("a misspelt name further along a union or a block over a held definition", () => {
    const BAG = lines("define bag {", "  size = 1", "}", "define bag.big {}");

    test("a property that the parts of a union hold with different kinds, or one with a number", async () => {
      const other = (value: string) => WEAPON + BAG + lines("define hero {", "  health = 1", "  pet = weapon.axe", "}", "define hero.ann {}", "define foe {", "  size = 1", `  pet = ${value}`, "}", "define foe.rat {}") + item("either: hero | foe = hero.ann");
      for (const [value, table] of [["bag.big", "weapon | bag"], ["1", "weapon"]] as const) {
        expect(await reports(other(value) + inScene("Got {item.sword.either.pet.power}."))).toEqual([]);
        expect(await reports(other(value) + inScene("Got {item.sword.either.pet.zz}."))).toEqual([missing("zz", table)]);
      }
      expect(await reports(other("bag.big") + inScene("Got {item.sword.either.pet.size}, {item.sword.either.pet.zz}."))).toEqual([missing("zz", "weapon | bag")]);
      expect(await reports(other('"cat"') + inScene("Got {item.sword.either.pet:upper()}, {item.sword.either.pet.len}, {item.sword.either.pet.power}."))).toEqual([]);
      expect(await reports(other('"cat"') + inScene("Got {item.sword.either.pet.zz}."))).toEqual([missing("zz", "weapon")]);
    });

    test("a property that is a block in one part of a union and a text or a picture in the other", async () => {
      const text = (value: string) => lines("define hero {", "  health = 1", "  pet { power = 1 }", "}", "define hero.ann {}", "define foe {", "  size = 1", `  pet = ${value}`, "}", "define foe.rat {}") + item("either: hero | foe = hero.ann");
      expect(await reports(text('"cat"') + inScene("Got {item.sword.either.pet:upper()}, {item.sword.either.pet.len}, {item.sword.either.pet.power}."))).toEqual([]);
      expect(await reports(text('"cat"') + inScene("Got {item.sword.either.pet.zz}."))).toEqual([missing("zz", "hero | foe")]);
      expect(await reports(text("image.none") + inScene("Got {item.sword.either.pet.src}."))).toEqual([]);
    });

    test("a property of the kind that the parts of a union hold themselves", async () => {
      const kinds = lines("define hero {", "  health = 1", "  pal = hero.bob", "}", "define hero.bob {}", "define foe {", "  size = 1", "  pal = foe.rat", "}", "define foe.rat {}");
      const text = kinds + item("either: hero | foe = hero.bob");
      expect(await reports(text + inScene("Got {item.sword.either.pal.pal.health}, {item.sword.either.pal.pal.size}."))).toEqual([]);
      expect(await reports(text + inScene("Got {item.sword.either.pal.zz}, {item.sword.either.pal.pal.zz}."))).toEqual([missing("zz", "hero | foe"), missing("zz", "hero | foe")]);
    });

    test("a property that the block writes, at its top and in a block of it", async () => {
      const kinds = lines("define hero {", "  health = 3", "  friend = hero.bob", "  team { mate = hero.bob }", "}", "define hero.bob {}");
      const text = kinds + item("leader = hero.bob") + lines("define item.axe {", "  leader {", "    friend = hero.bob", "    team { mate = hero.bob }", "  }", "}");
      await inBothModes(text + inScene("Got {item.axe.leader.friend.health}, {item.axe.leader.team.mate.health}."), []);
      await inBothModes(text + inScene("Got {item.axe.leader.friend.helth}, {item.axe.leader.team.mate.helth}."), [missing("helth", "hero", "health"), missing("helth", "hero", "health")]);
    });

    test("a block of the kind names the kind and suggests its names", async () => {
      const text = WEAPON + HERO + item("leader = weapon.axe", "either: weapon | hero = weapon.axe") + lines("define item.axe {", "  leader { declare luck = 2 }", "}");
      const lngth = (table: string) => missing("lngth", table, "length");
      expect(await reports(text + inScene("Got {item.sword.leader.grip.lngth}, {item.sword.either.grip.lngth}, {item.axe.leader.grip.lngth}."))).toEqual([lngth("weapon"), lngth("weapon | hero"), lngth("weapon")]);
      await inBothModes(text + inScene("& item.axe.leader.grip.lngth = 1"), [added("lngth", "weapon", "length")]);
    });
  });

  test.each(["p = morph.grow", "p: morph = morph.grow"])("an optional setting of a morph is known on the morph and through `%s`", async (held) => {
    const text = lines("define morph.grow {", '  method = "match"', '  replay { chance = "50%" }', "  keyframes {", '    (from) { screen { state = "off" } }', '    (to) { screen { state = "on" } }', "  }", "}", "define morph.big as grow {", '  spread = "1px"', "}", "define hero {", `  ${held}`, "}", "define hero.ann {", '  p { depth = "rest" }', "}", "define hero.bob {}");
    const reader = lines("function read(m: morph)", "  local grow = morph.grow", "  return m.spread or grow.when", "end");
    const right = ["morph.grow", "morph.big", "hero.ann.p", "hero.bob.p"].map((path) => `Got {${path}.method}, {${path}.replay.chance}, {${path}.unless}, {${path}.timing.sync}.`);
    await inBothModes(text + reader + inScene(...right, "Got {read(morph.big)}.", '& hero.bob.p.method = "bend"', '& morph.grow.spread = "1px"'), []);
    await inBothModes(text + inScene("Got {morph.grow.metod}, {hero.ann.p.metod}, {hero.bob.p.timing.synk}."), [missing("metod", "grow", "method"), missing("metod", "morph", "method"), missing("synk", "morph", "sync")]);
    await inBothModes(text + inScene('& hero.bob.p.spred = "1px"'), [added("spred", "morph", "spread")]);
  });

  test("the positions of a morph's and a text effect's keyframes are no names to read, and none is suggested", async () => {
    const keyframes = "  keyframes { (from) { opacity = 0 }; (to) { opacity = 1 } }";
    const text = lines("define texteffect.bounce {", keyframes, "}", "define morph.grow {", '  method = "match"', '  keyframes { (from) { screen { state = "off" } }; (to) { screen { state = "on" } } }', "}", "define hero {", "  p = morph.grow", "}", "define hero.ann {}");
    expect(await reports(text + inScene("Got {texteffect.bounce.keyframes.to}, {morph.grow.keyframes.from}, {hero.ann.p.keyframes.from}, {hero.ann.p.keyframes.frm}."))).toEqual([missing("to", "bounce"), missing("from", "grow"), missing("from", "morph"), missing("frm", "morph")]);
    await inBothModes(text + inScene("& morph.grow.keyframes.from = 1"), ["from: Cannot add property `from` to morph `grow`"]);
    await inBothModes(text + inScene("Got {morph.grow.keyframes[1].offset}, {texteffect.bounce.keyframes[1].opacity}."), []);
  });

  test("a misspelt name of any part of a union has a suggestion, whichever part is first", async () => {
    const kinds = HERO + lines("define framing.close {", "  zoom = 2", "}", "define morph.grow {", '  method = "match"', '  keyframes { (from) { screen { state = "off" } }; (to) { screen { state = "on" } } }', "}");
    for (const [first, second, value] of [["framing", "hero", "framing.close"], ["hero", "framing", "hero.ann"], ["morph", "hero", "morph.grow"], ["hero", "morph", "hero.ann"]] as const)
      expect(await reports(kinds + item(`p: ${first} | ${second} = ${value}`) + inScene("Got {item.sword.p.helth}."))).toEqual([missing("helth", `${first} | ${second}`, "health")]);
    expect(await reports(kinds + item("p: hero | morph = hero.ann") + inScene("Got {item.sword.p.metod}."))).toEqual([missing("metod", "hero | morph", "method")]);
  });

  test("a key that one part of a union has and one definition of the other allows is no mistake in `strict`", async () => {
    for (const [name, body] of [["big", "..."], ["saw", "declare health = 1"]]) {
      const text = HERO + lines("define tool {", "  size = 1", "}", `define tool.${name} {`, `  ${body}`, "}") + item(`either: tool | hero = tool.${name}`);
      await inBothModes(text + inScene("Got {item.sword.either.health}.", "& item.sword.either.health = 2"), []);
      expect((await reports(STRICT + text + inScene("Got {item.sword.either.size}."))).join()).toMatch(/Key 'size' is missing from 'hero'/);
    }
  });

  test("a property that a kind and a written table both have, with different names in it", async () => {
    const kinds = FOE + lines("define hero {", "  health = 1", "  rival = foe.rat", "  mood = nil", "}", "define hero.bob {}");
    const text = kinds + item("either: hero | { rival: { speed: number }, mood: { speed: number } } = hero.bob");
    expect(await reports(text + inScene("Got {item.sword.either.rival.size}, {item.sword.either.rival.speed}, {item.sword.either.mood.zz}."))).toEqual([]);
    expect(await reports(text + inScene("Got {item.sword.either.rival.zz}."))).toEqual([missing("zz", "foe")]);
  });

  test("a kind with an open mark takes any name, and so does a property that starts as `nil`", async () => {
    const bag = lines("define bag {", "  size = 1", "  ...", "}", "define bag.big {}");
    await inBothModes(bag + item("typed: bag = bag.big", "plain = bag.big", "none = nil") + inScene("Got {item.sword.typed.zz}, {item.sword.plain.zz}, {item.sword.none.zz}."), []);
  });
});

describe("the kind that a property's first value sets (I-4440)", { timeout: LIMIT }, () => {
  test("holds for a block's property, one that `declare` adds and one that a script adds to a built-in kind", async () => {
    const soldier = lines("define soldier {", "  gear {", "    main = weapon.axe", "  }", "}", "override soldier {", "  declare spare = weapon.axe", "}", "override character {", "  declare weapon = weapon.axe", "}");
    const given = lines("define soldier.kim {", "  gear {", "    main = foe.rat", "  }", "  spare = foe.rat", "}", "define character.mia {", "  weapon = foe.rat", "}");
    const paths = ["soldier.kim.gear.main", "soldier.kim.spare", "character.mia.weapon"];
    await inBothModes(WEAPON + FOE + soldier + given + inScene(...paths.map((path) => `Got {${path}.power}.`)), Array(3).fill(wrong("foe.rat", "weapon", "foe")));
    await inBothModes(WEAPON + soldier + lines("define soldier.kim {}", "define character.mia {}") + inScene(...paths.map((path) => `Got {${path}.powr}.`)), Array(3).fill(missing("powr", "weapon", "power")));
  });

  test("the pictures count as one kind, and so do the sounds", async () => {
    const kinds = lines("define filteredimage.night {}", "define synth.beep {}") + WEAPON;
    const media = item("look = image.portrait", "voice = synth.beep");
    const other = (look: string, voice: string) => lines("define item.axe {", `  look = ${look}`, `  voice = ${voice}`, "}");
    await inBothModes(kinds + media + other("filteredimage.night", "audio.none") + inScene("Got {item.axe.look.ext}, {item.axe.look.image}, {item.axe.voice.shape}."), []);
    await inBothModes(kinds + media + other("weapon.axe", "weapon.axe") + inScene("Axe."), [
      wrong("weapon.axe", "filteredimage | image | layeredimage", "weapon"),
      wrong("weapon.axe", "audio | layeredaudio | synth", "weapon"),
    ]);
  });

  test("a built-in property keeps its own rule", async () => {
    const aims = lines("define animation.a {", "  target = image.portrait", "}", "define animation.b {", '  target = "portrait"', "}");
    await inBothModes(aims + inScene("Got {animation.a.target.zz}."), []);
  });

  test("a type alias with the kind's name in a script changes nothing", async () => {
    await inBothModes(lines("type hero = number") + HERO + item("leader = hero.ann") + inScene("Got {item.sword.leader.zz}."), [missing("zz", "hero")]);
  });
});

describe("edits of a held kind (I-4440)", { timeout: LIMIT }, () => {
  test.each([": hero", ""])("a name that is added, taken away or renamed in the kind of `leader%s` is followed from another file", async (type) => {
    const { edit, step } = livingSession({ [MAIN]: inScene("Got {item.sword.leader.friend.luck}."), [OTHER]: item(`leader${type} = hero.ann`) + lines("define hero {", "  health = 1", `  friend${type} = hero.ann`, "}", "define hero.ann {}") });
    const unknown = [missing("luck", "hero")];
    expect((await step()).found).toEqual(unknown);
    edit(OTHER, "  health = 1", "  health = 1\n  luck = 1");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "  luck = 1", "  lucky = 1");
    expect((await step()).found).toEqual([missing("luck", "hero", "lucky")]);
    edit(OTHER, "define hero.ann {}", "define hero.ann {\n  declare luck = 1\n}");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "  declare luck = 1\n", "");
    edit(OTHER, "  lucky = 1\n", "");
    expect((await step()).found).toEqual(unknown);
  });

  test("a kind far along a path is followed, and an edit of an unrelated one checks nothing", async () => {
    const chain = ["b", "c", "d", "e", "f", "g"].map((next, at) => lines(`define k${"abcdef"[at]} {`, `  next = k${next}.one`, "}", `define k${"abcdef"[at]}.one {}`)).join("");
    const last = lines("define kg {", "  size = 1", "}", "define kg.one {}");
    const { edit, step } = livingSession({ [MAIN]: inScene("Got {ka.one.next.next.next.next.next.next.luck}."), [OTHER]: chain + last + HERO });
    expect((await step()).found).toEqual([missing("luck", "kg")]);
    edit(OTHER, "  size = 1", "  luck = 1");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "  health = 3", "  health = 3\n  mood = 1");
    expect(await step()).toEqual({ found: [], checked: 0 });
    edit(OTHER, "  luck = 1", "  size = 1");
    expect((await step()).found).toEqual([missing("luck", "kg")]);
  });

  test("a first value of another kind, a written type and `nil` change what the property takes", async () => {
    const { edit, step } = livingSession({ [MAIN]: HERO + FOE + item("leader = hero.ann") + lines("define item.axe {", "  leader = foe.rat", "}") + inScene("Got {item.sword.leader.health}.") });
    expect((await step()).found).toEqual([wrong("foe.rat", "hero", "foe")]);
    edit(MAIN, "  leader = hero.ann", "  leader = foe.rat");
    expect((await step()).found).toEqual([missing("health", "foe")]);
    edit(MAIN, "  leader = foe.rat", "  leader: hero | foe = foe.rat");
    expect((await step()).found).toEqual([]);
    edit(MAIN, "  leader: hero | foe = foe.rat", "  leader = nil");
    expect((await step()).found).toEqual([]);
    edit(MAIN, "  leader = nil", "  leader = hero.ann");
    expect((await step()).found).toEqual([wrong("foe.rat", "hero", "foe")]);
  });
});
