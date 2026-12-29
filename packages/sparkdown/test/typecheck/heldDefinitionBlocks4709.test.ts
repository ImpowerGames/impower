import { describe, expect, test } from "vitest";
import { finishedProgramView } from "../../src/compiler/validators";
import { levelsInside, ownLevel } from "../../src/compiler/validators/tables/heldDefinitions";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = ["", STRICT];

const WEAPON = lines("define weapon {", "  power = 3", "  grip {", "    length = 1", "  }", "}", "define weapon.axe {", "  declare blade = 2", "}", "define weapon.bow {}");
const END = inScene("Hi.");
const soldier = (...body: string[]) => lines("define soldier {", ...body.map((line) => `  ${line}`), "}");
const kim = (...body: string[]) => lines("define soldier.kim {", ...body.map((line) => `  ${line}`), "}");

const question = (meant?: string) => (meant ? ` Did you mean \`${meant}\`?` : "");
const unknown = (key: string, kind: string, meant?: string) => `${key}: Cannot add property \`${key}\` to ${kind}.${question(meant)} To add it on purpose, write \`declare ${key}\`.`;
const inTable = (key: string, kind: string, block: string, meant?: string) =>
  `${key}: Cannot add property \`${key}\` to ${kind}.${question(meant)} To add it on purpose, write it in a block instead of a table: \`${block}\`.`;

const inBothModes = async (text: string, expected: readonly string[], files: Record<string, string> = {}) => {
  for (const mode of MODES) expect(await reports(mode + text, files), mode).toEqual(expected);
};

describe("a misspelt name in a block written over a property that holds a definition (I-4709)", { timeout: LIMIT }, () => {
  describe.each([
    ["with a written type", "equipped: weapon = weapon.axe"],
    ["without one", "equipped = weapon.axe"],
  ])("%s", (_, equipped) => {
    const kinds = WEAPON + soldier(equipped);

    test("is reported in a block and in a table", async () => {
      await inBothModes(kinds + kim("equipped { powr = 2 }") + END, [unknown("powr", "weapon", "power")]);
      await inBothModes(kinds + kim("equipped = { powr = 2 }") + END, [inTable("powr", "weapon", "equipped { declare powr = … }", "power")]);
    });

    test.each(["override soldier.kim {", "replace soldier.kim {", "override soldier {"])("is reported in `%s`", async (header) => {
      await inBothModes(kinds + kim() + lines(header, "  equipped { powr = 2 }", "}") + END, [unknown("powr", "weapon", "power")]);
    });

    test("is reported in the table given to `new`", async () => {
      const made = (table: string) => inScene(`& local made = new soldier({ equipped = ${table} })`, "Got {made.equipped}.");
      await inBothModes(kinds + made("{ powr = 2 }"), ["powr: Cannot add property `powr` to weapon. Did you mean `power`?"]);
      await inBothModes(kinds + made("{ power = 2, blade = 1, grip = { length = 2 } }"), []);
    });

    test("is reported inside a block of the held definition, and a name in the wrong block is suggested with its place", async () => {
      await inBothModes(kinds + kim("equipped { grip { lenght = 2 } }") + END, [unknown("lenght", "weapon", "length")]);
      await inBothModes(kinds + kim("equipped { length = 2 }") + END, [unknown("length", "weapon", "grip { length }")]);
    });

    test("a name of the kind or of the held definition is no mistake", async () => {
      await inBothModes(kinds + kim("equipped {", "  power = 2", "  blade = 1", "  grip { length = 2 }", "}") + END, []);
      const bow = lines("define soldier.moe {", "  equipped = weapon.bow", "}", "define soldier.bob as moe {", "  equipped { blade = 2 }", "}");
      await inBothModes(kinds + bow + END, [unknown("blade", "weapon")]);
    });

    test("a block in a `define` is held to what the property holds there, whatever an `override` gives it later", async () => {
      const text = kinds + kim("equipped { blade = 1; powr = 2 }") + lines("override soldier.kim {", "  equipped = weapon.bow", "}");
      await inBothModes(text + END, [unknown("powr", "weapon", "power")]);
    });

    test("an open mark in the block, or in a block inside it, lets any name be added there and in what is built on it", async () => {
      const bob = lines("define soldier.bob as kim {", "  equipped { custom = 2 }", "}");
      await inBothModes(kinds + kim("equipped {", "  ...", "  custom = 1", "}") + bob + END, []);
      await inBothModes(kinds + kim("equipped {", "  ...", "}") + inScene("& local made = new soldier.kim({ equipped = { custom = 1 } })", "Got {made.equipped}."), []);
      await inBothModes(kinds + kim("equipped {", "  grip {", "    ...", "    custom = 1", "  }", "  powr = 2", "}") + END, [unknown("powr", "weapon", "power")]);
    });

    test("`declare` adds a name, also for what is built on the definition, and is not needed for one that is there", async () => {
      const added = kim("equipped {", "  declare edge = 2", "}") + lines("define soldier.bob as kim {", "  equipped { edge = 3 }", "}");
      await inBothModes(kinds + added + END, []);
      await inBothModes(kinds + kim("equipped {", "  declare power = 2", "  declare blade = 1", "}") + END, [
        "declare: Property `power` is already declared by weapon; remove `declare` to override it.",
        "declare: Property `blade` is already declared by weapon `axe`; remove `declare` to override it.",
      ]);
    });
  });

  test("a written type with no value names the kind as well (I-4825)", async () => {
    const kinds = WEAPON + soldier("equipped: weapon");
    const unset = "severity 1 equipped: weapon: Nothing is set here. Write `equipped: weapon = …` to give it a value, or `equipped = weapon` if `weapon` is the value.";
    await inBothModes(kinds + kim("equipped { powr = 2; power = 2 }") + END, [unset, unknown("powr", "weapon", "power")]);
  });

  test("a property inside a block, and one of the held definition that holds another", async () => {
    const gem = lines("define gem {", "  hue = 1", "}", "define gem.ruby {}", "define ring {", "  stone = gem.ruby", "}", "define ring.gold {}");
    const text = WEAPON + gem + soldier("gear {", "  main = weapon.axe", "}", "worn = ring.gold");
    await inBothModes(text + kim("gear { main { powr = 1 } }", "worn { stone { huee = 2; hue = 3 } }") + END, [unknown("powr", "weapon", "power"), unknown("huee", "gem", "hue")]);
  });

  test("a kind that holds one of its own is followed as far as a block goes", async () => {
    const hero = lines("define hero {", "  health = 1", "  friend = hero.bob", "}", "define hero.bob {}", "define hero.ann {", "  friend { friend { friend { helth = 1; health = 2 } } }", "}");
    await inBothModes(hero + END, [unknown("helth", "hero", "health")]);
  });

  test.each(["friend: hero", "friend"])("`%s` = hero.bob is looked up once for each depth it can be held at", async (friend) => {
    const text = lines("define hero {", "  health = 1", `  ${friend} = hero.bob`, "}", "define hero.bob {}", "define hero.ann {}") + END;
    const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
    const view = finishedProgramView(program, { definitions: {} });
    const kinds = friend === "friend" ? 1 : 2;
    let levels = [ownLevel(view, "hero", "ann", false)];
    for (let depth = 1; depth <= 12; depth++) {
      levels = levelsInside(view, levels, "friend");
      expect(levels).toHaveLength(1 + kinds * depth);
    }
  });

  test("the keyframes and the timing of a held animation", async () => {
    const fade = lines("define animation.fade {}") + soldier("entrance = animation.fade");
    const block = kim("entrance {", "  keyframes {", "    from { opacity = 0; opacty = 1 }", "    to { opacity = 1 }", "  }", "  timing { durration = 1 }", "}");
    await inBothModes(fade + block + END, [unknown("opacty", "animation", "opacity"), unknown("durration", "animation", "duration")]);
  });

  test.each([
    ["weapon?", "weapon.axe"],
    ["weapon?", "nil"],
    ["weapon | string", '"none"'],
  ])("`%s` = %s has the names of the kind", async (type, value) => {
    await inBothModes(WEAPON + soldier(`equipped: ${type} = ${value}`) + kim("equipped { power = 1; grip { length = 1 } }") + END, []);
    const found = await reports(WEAPON + soldier(`equipped: ${type} = ${value}`) + kim("equipped { powr = 2; power = 1; grip { lenght = 2 } }") + END);
    expect(found).toEqual(expect.arrayContaining([unknown("powr", "weapon", "power"), unknown("lenght", "weapon", "length")]));
  });

  test("a type that names a kind and a table has the names of both, at each level", async () => {
    const text = WEAPON + soldier("equipped: weapon | { luck: number, grip: { width: number } } = weapon.axe");
    await inBothModes(text + kim("equipped {", "  luck = 1", "  power = 1", "  grip { width = 1; length = 2 }", "}") + END, []);
    await inBothModes(text + kim("equipped {", "  lukc = 1", "  grip { widht = 1; lenght = 2 }", "}") + END, [
      unknown("lukc", "weapon", "luck"),
      unknown("widht", "weapon", "width"),
      unknown("lenght", "weapon", "length"),
    ]);
  });

  test("a kind in a list and in a written table", async () => {
    const hero = lines("define hero {", "  health = 1", "}", "define hero.ann {}");
    const text = hero + soldier("squad: { hero } = { hero.ann }", "pair: { lead: hero } = { lead = hero.ann }", "loose = { hero.ann }");
    await inBothModes(text + kim("squad = { { health = 1, helth = 2 } }", "pair { lead { helth = 2 } }", "loose = { hero.ann, { helth = 2 } }") + END, [
      inTable("helth", "hero", "squad { { declare helth = … } }", "health"),
      unknown("helth", "hero", "health"),
    ]);
  });
});

describe("a block over a held definition that takes any name (I-4709)", { timeout: LIMIT }, () => {
  test.each(["any", "weapon | any", "weapon | { [string]: number }", "typeof(weapon.axe)"])("one typed `%s`", async (type) => {
    await inBothModes(WEAPON + soldier(`equipped: ${type} = weapon.axe`) + kim("equipped { powr = 2; grip { lenght = 2 } }") + END, []);
  });

  test("one whose type is an alias of another file", async () => {
    const found = await reports(WEAPON + soldier("equipped: Armed = weapon.axe") + kim("equipped { powr = 2 }") + END, { [OTHER]: lines("type Armed = { powr: number }") });
    expect(found.filter((report) => report.startsWith("powr"))).toEqual([]);
  });

  test("one of a kind with an open mark, at the top or in a block, and one of a `style`", async () => {
    const bag = lines("define bag {", "  size = 1", "  ...", "}", "define bag.big {}", "define box {", "  parts {", "    ...", "  }", "}", "define box.red {}", "define style.plain {}");
    const text = bag + soldier("bag = bag.big", "typed: bag = bag.big", "box = box.red", "look = style.plain");
    await inBothModes(text + kim("bag { zz = 1 }", "typed { zz = 1 }", "box { parts { zz = 1 } }", "look { zz = 1 }") + END, []);
  });

  test("a property that starts as `nil`", async () => {
    await inBothModes(WEAPON + soldier("equipped = nil") + kim("equipped { powr = 2 }") + END, []);
  });
});

describe("edits of the kind that a block changes (I-4709)", { timeout: LIMIT }, () => {
  test.each([": weapon", ""])("a name that is renamed in the kind of `equipped%s` is followed from another file", async (type) => {
    const { edit, step } = livingSession({ [MAIN]: kim("equipped { powr = 2 }") + END, [OTHER]: WEAPON + lines("define sword {", "  powr = 1", "}", "define sword.short {}") + soldier(`equipped${type} = weapon.axe`) });
    const unknownPower = [unknown("powr", "weapon", "power")];
    expect((await step()).found).toEqual(unknownPower);
    edit(OTHER, "  power = 3", "  powr = 3");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "  powr = 3", "  power = 3");
    expect((await step()).found).toEqual(unknownPower);
    edit(OTHER, "  declare blade = 2", "  declare powr = 2");
    expect((await step()).found).toEqual([]);
    edit(OTHER, "  declare powr = 2", "  declare blade = 2");
    edit(OTHER, `equipped${type} = weapon.axe`, `equipped${type && ": sword"} = sword.short`);
    expect((await step()).found).toEqual([]);
  });
});
