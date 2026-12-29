import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import {
  compileScript,
  errorsOf,
  programSession,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "../program/programHarness";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { reports } from "../typecheck/typeReports";

vi.setConfig({ testTimeout: 240_000 });

type Tables = Record<string, Record<string, any>>;

const KEEPS = "`nil` does not clear a property here. Leave the property out, so that it keeps the value it has.";
const INHERITS = "`nil` does not clear a property here. Leave the property out, so that it has the value it inherits.";

const NILS = ["nil", "(nil)", "((nil))", "nil :: any", "(nil :: any)"];

const HERO = `define hero {
  nickname: string? = "Al"
  title = "Sir"
  stats {
    label: string? = "x"
    size = 1
    deep {
      note = "n"
      more = 2
    }
  }
}
define hero.ann {
}
define hero.bob {
  nickname = "Bob"
  title = "Dr"
}
define hero.cat as bob {
}
`;

const NAMES = `scene start
  Hero {hero.nickname}, Ann {hero.ann.nickname}, Bob {hero.bob.nickname}, Cat {hero.cat.nickname}.
end
`;

const block = (head: string, ...lines: string[]) => `${head} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const told = (text: string, context: RecordingContext) => {
  const { beats, errors } = storyBeats(recordedScript(text, context), "start");
  expect(errors).toEqual([]);
  return beats.map((beat) => beat.text.trim());
};

const live = (program: SparkProgram): Tables => buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Tables;

const readBy = (tables: Tables, read: (struct: any) => unknown) =>
  Object.fromEntries(["$default", "ann", "bob", "cat"].map((name) => [name, read(tables["hero"]![name])]));

function bothContexts(text: string, read: (struct: any) => unknown) {
  const { program } = compileScript(text);
  expect(errorsOf(program)).toEqual([]);
  const values = readBy(program.context as Tables, read);
  expect(readBy(live(program), read)).toEqual(values);
  return values;
}

describe("`nil` in an `override` of a kind clears the property (I-4299)", () => {
  test.each([
    ["with a written type", HERO],
    ["without a written type", HERO.replaceAll(": string?", "")],
  ])("for the kind and what inherits it, %s", (_label, hero) => {
    for (const nil of NILS) {
      expect(bothContexts(hero + block("override hero", `nickname = ${nil}`) + NAMES, ({ nickname }) => nickname)).toEqual({
        $default: undefined,
        ann: undefined,
        bob: "Bob",
        cat: "Bob",
      });
    }
  });

  test("and the story reads nil", (context) => {
    expect(told(HERO + block("override hero", "nickname = nil") + NAMES, context)).toEqual(["Hero nil, Ann nil, Bob Bob, Cat Bob."]);
  });

  test.each([
    ["a block", block("override hero", "stats {", "  label = nil", "  size = 5", "  deep { note = nil }", "}")],
    ["a table", block("override hero", "stats = { label = nil, size = 5, deep = { note = nil } }")],
    ["a bracketed name", block("override hero", "stats {", '  ["label"] = nil', "  size = 5", '  ["deep"] = { ["note"] = nil }', "}")],
  ])("in %s, beside the values written there", (_label, override) => {
    for (const struct of Object.values(bothContexts(HERO + override + NAMES, ({ stats }) => stats))) {
      expect(struct).toEqual({ size: 5, deep: { more: 2 } });
    }
  });

  test("in the story, in a nested block", (context) => {
    const scene = "scene start\n  Label {hero.stats.label}, size {hero.stats.size}, note {hero.ann.stats.deep.note}, more {hero.ann.stats.deep.more}.\nend\n";
    expect(told(HERO + block("override hero", "stats {", "  label = nil", "  deep { note = nil }", "}") + scene, context)).toEqual([
      "Label nil, size 1, note nil, more 2.",
    ]);
  });

  test("for a `store` property, whose value each definition copies", (context) => {
    const hero = HERO.replace('  title = "Sir"', '  store title = "Sir"');
    const scene = "scene start\n  & made = new hero()\n  Hero {hero.title}, Ann {hero.ann.title}, Bob {hero.bob.title}, made {made.title}.\nend\n";
    expect(told(`${hero}store made = nil\n${block("override hero", "title = nil")}${scene}`, context)).toEqual(["Hero nil, Ann nil, Bob Dr, made nil."]);
  });

  test.for([
    ["a list", 'x = { "a", "b" }'],
    ["a table", "x = { size = 1 }"],
    ["a block", "x { size = 1 }"],
    ["a reference", "x = hero.bob"],
    ["a function", "x = function() return 1 end"],
    ["a method", "x() return 1 end"],
  ])("where the property holds %s", ([, property], context) => {
    const hero = HERO.replace('  title = "Sir"', `  ${property}\n  title = "Sir"`);
    const scene = "scene start\n  Hero {hero.x == nil}, Ann {hero.ann.x == nil}, Bob {hero.bob.x == nil}.\nend\n";
    const cleared = hero + block("override hero", "x = nil") + scene;
    const { program } = compileScript(cleared);
    for (const tables of [program.context as Tables, live(program)]) expect(readBy(tables, ({ x }) => x)).toEqual({});
    expect(told(hero + scene, context)).toEqual(["Hero false, Ann false, Bob false."]);
    expect(told(cleared, context)).toEqual(["Hero true, Ann true, Bob true."]);
  });

  test("under a key the story computes", (context) => {
    const override = `store word = "nick"\n${block("override hero", '[word .. "name"] = nil')}`;
    expect(told(HERO + override + NAMES, context)).toEqual(["Hero nil, Ann nil, Bob Bob, Cat Bob."]);
  });

  test("where the last of several blocks holds, wherever the kind is written", (context) => {
    const cleared = block("override hero", "nickname = nil");
    const set = block("override hero", 'nickname = "Zed"');
    const [hero, ...rest] = NAMES.split("\n");
    const names = [hero, ...rest].join("\n");
    expect(told(HERO + set + cleared + names, context)).toEqual(["Hero nil, Ann nil, Bob Bob, Cat Bob."]);
    expect(told(HERO + cleared + set + names, context)).toEqual(["Hero Zed, Ann Zed, Bob Bob, Cat Bob."]);
    expect(told(cleared + HERO + names, context)).toEqual(["Hero nil, Ann nil, Bob Bob, Cat Bob."]);
  });

  test.for([
    ["alone", ["label = nil"], 1],
    ["beside a value", ["label = nil", "size = 5"], 5],
    ["beside a deeper one", ["label = nil", "deep { note = nil }"], 1],
  ] as const)("below a call that sets the property again, %s", ([, lines, size], context) => {
    const touch = 'function touch(t)\n  local u = t\n  u.nickname = "again"\n  u.stats.label = "again"\n  u.stats.deep.note = "again"\n  return 1\nend\n';
    const override = block("override hero", "nickname = nil", "stats {", ...lines, "}");
    const scene = "scene start\n  {hero.nickname} {hero.stats.label} {hero.stats.size}, {hero.ann.nickname} {hero.ann.stats.label} {hero.ann.stats.size}, note {hero.stats.deep.note}.\nend\n";
    const note = lines.some((line) => line.includes("note")) ? "nil" : "again";
    expect(told(`${touch}${HERO}store done = touch(hero)\n${override}${scene}`, context)).toEqual([`nil nil ${size}, nil nil ${size}, note ${note}.`]);
  });

  test("and a table that the script already holds stays the kind's own", (context) => {
    const grab = "function grab(t)\n  return t.stats\nend\n";
    const scene = "scene start\n  & held.size = 9\n  {held == hero.stats}, {hero.stats.size}, {hero.stats.label}.\nend\n";
    const told9 = (...lines: string[]) => told(`${grab}${HERO}store held = grab(hero)\n${block("override hero", "stats {", ...lines, "}")}${scene}`, context);
    expect(told9("size = 5")).toEqual(["true, 9, x."]);
    expect(told9("size = 5", "label = nil")).toEqual(["true, 9, nil."]);
  });

  test("where a definition has the property's name", (context) => {
    const override = block("define hero.nickname", 'title = "Nick"') + block("override hero", "nickname = nil");
    const scene = "scene start\n  Title {hero.nickname.title}, Ann {hero.ann.nickname}, Bob {hero.bob.nickname}.\nend\n";
    expect(told(HERO + override + scene, context)).toEqual(["Title Nick, Ann nil, Bob Bob."]);
  });

  test("and the hover shows no line for it", () => {
    const { program } = compileScript(HERO + block("override hero", "nickname = nil") + NAMES);
    expect(program.runtimeLines?.["hero"]).toBeUndefined();
  });

  test("of a built-in kind", () => {
    const read = ({ context }: SparkProgram) => (context as Tables)["character"]!["ann"];
    const ann = 'define character.ann {\n  name = "ANN"\n}\n';
    const avatars = (override: string) => {
      const { program } = compileScript(`${ann}${override}scene start\n  Hello.\nend\n`, { seedBuiltinsIntoStory: true });
      expect(errorsOf(program)).toEqual([]);
      return [read(program).avatar, live(program)["character"]!["ann"].avatar];
    };
    expect(avatars("")).toEqual(["", ""]);
    expect(avatars(block("override character", "avatar = nil"))).toEqual([undefined, undefined]);
  });

  test("added, changed and removed in a running program, as in a new one", () => {
    const session = programSession(HERO + NAMES);
    const values = (program: SparkProgram) => ({
      compiled: readBy(program.context as Tables, ({ nickname, stats }) => [nickname, stats]),
      running: readBy(live(program), ({ nickname, stats }) => [nickname, stats]),
    });
    const step = (before: string, after: string) => {
      session.edit(before, after);
      const now = values(session.program);
      expect(now).toEqual(values(compileScript(session.text).program));
      expect(now.running).toEqual(now.compiled);
      return now.running["ann"];
    };
    const stats = { label: "x", size: 1, deep: { note: "n", more: 2 } };
    expect(step("scene start", `${block("override hero", "nickname = nil")}scene start`)).toEqual([undefined, stats]);
    expect(step("nickname = nil", 'nickname = "Zed"')).toEqual(["Zed", stats]);
    expect(step('nickname = "Zed"', "nickname = (nil)")).toEqual([undefined, stats]);
    expect(step("nickname = (nil)", "stats { label = nil }")).toEqual(["Al", { size: 1, deep: { note: "n", more: 2 } }]);
    expect(step("stats { label = nil }", "stats { size = nil }")).toEqual(["Al", { label: "x", deep: { note: "n", more: 2 } }]);
    expect(step(block("override hero", "stats { size = nil }"), "")).toEqual(["Al", stats]);
  });
});

test("`(nil)` and `nil :: any` are defaults of a kind, as `nil` is (I-4299)", (context) => {
  const scene = "scene start\n  It is {foo.p}, and {foo.stats.q}.\nend\n";
  for (const nil of NILS) {
    for (const type of ["", ": string?"]) {
      const text = block("define foo", `p${type} = ${nil}`, "stats {", `  q${type} = ${nil}`, "  size = 1", "}") + scene;
      const { program } = compileScript(text);
      expect(errorsOf(program)).toEqual([]);
      expect((program.context as Tables)["foo"]!["$default"]).toEqual({ $type: "foo", $name: "$default", stats: { size: 1 } });
    }
  }
  expect(told(block("define foo", "p = (nil)", "stats { q = nil :: any }") + scene, context)).toEqual(["It is nil, and nil."]);
});

describe("`nil` in an `override` of one definition shows what it inherits (I-4299)", () => {
  const bobIs = (text: string, nickname: string | undefined, cat = nickname) => {
    const values = bothContexts(text + NAMES, (struct) => struct.nickname);
    expect([values["bob"], values["cat"]]).toEqual([nickname, cat]);
  };

  const OWN_STATS = HERO.replace('  title = "Dr"\n', '  title = "Dr"\n  stats {\n    label = "b"\n    size = 7\n    deep { note = "own" }\n  }\n');

  test.each([
    ["with a written type", HERO],
    ["without a written type", HERO.replaceAll(": string?", "")],
  ])("from the kind, %s", (_label, hero) => {
    for (const nil of NILS) bobIs(hero + block("override hero.bob", `nickname = ${nil}`), "Al");
  });

  test("from the kind, in the story", (context) => {
    expect(told(HERO + block("override hero.bob", "nickname = nil") + NAMES, context)).toEqual(["Hero Al, Ann Al, Bob Al, Cat Al."]);
  });

  test("from a kind that is cleared too", (context) => {
    const cleared = HERO + block("override hero.bob", "nickname = nil") + block("override hero", "nickname = nil");
    bobIs(cleared, undefined);
    expect(told(cleared + NAMES, context)).toEqual(["Hero nil, Ann nil, Bob nil, Cat nil."]);
  });

  test("from another definition", (context) => {
    const hero = HERO.replace("define hero.cat as bob {\n", 'define hero.cat as bob {\n  nickname = "Cat"\n');
    const cat = block("override hero.cat", "nickname = nil");
    bobIs(hero + cat, "Bob");
    bobIs(hero + cat + block("override hero.bob", "nickname = nil"), "Al");
    expect(told(hero + cat + NAMES, context)).toEqual(["Hero Al, Ann Al, Bob Bob, Cat Bob."]);
  });

  test("in the order of the blocks", (context) => {
    const cleared = block("override hero.bob", "nickname = nil");
    const rob = block("override hero.bob", 'nickname = "Rob"');
    const replaced = block("replace hero.bob", 'nickname = "Bo"');
    const cases = [
      [HERO + rob + cleared, "Al"],
      [HERO + cleared + rob, "Rob"],
      [cleared + HERO, "Al"],
      [HERO + replaced + cleared, "Al"],
      [HERO + cleared + replaced, "Bo"],
    ] as const;
    for (const [text, nickname] of cases) {
      bobIs(text, nickname);
      expect(told(text + NAMES, context)).toEqual([`Hero Al, Ann Al, Bob ${nickname}, Cat ${nickname}.`]);
    }
  });

  test.each([
    ["a block", block("override hero.bob", "stats {", "  label = nil", "  deep { note = nil }", "}")],
    ["a table", block("override hero.bob", "stats = { label = nil :: any, deep = { note = (nil) } }")],
    ["a bracketed name", block("override hero.bob", "stats {", '  ["label"] = nil', '  ["deep"] = { ["note"] = nil }', "}")],
  ])("in %s, at each level", (_label, override) => {
    const statsOf = (text: string) => bothContexts(OWN_STATS + text + NAMES, ({ stats }) => stats)["bob"];
    const deep = { note: "n", more: 2 };
    expect(statsOf(override)).toEqual({ label: "x", size: 7, deep });
    expect(statsOf(override + block("override hero", "stats { label = nil }"))).toEqual({ size: 7, deep });
    expect(statsOf(block("override hero.bob", "stats = nil"))).toEqual({ label: "x", size: 1, deep });
  });

  test("in the story, at each level", (context) => {
    const scene = "scene start\n  Label {hero.bob.stats.label}, size {hero.bob.stats.size}, note {hero.bob.stats.deep.note}, cat {hero.cat.stats.label}.\nend\n";
    const nested = block("override hero.bob", "stats {", "  label = nil", "  deep { note = nil }", "}");
    expect(told(OWN_STATS + scene, context)).toEqual(["Label b, size 7, note own, cat b."]);
    const emptied = OWN_STATS.replace("    size = 7\n", "");
    expect(told(emptied + nested + scene, context)).toEqual(["Label x, size 1, note n, cat x."]);
    expect(told(HERO + nested + scene, context)).toEqual(["Label x, size 1, note n, cat x."]);
    expect(told(HERO + nested.replace("override hero.bob", "replace hero.bob") + scene, context)).toEqual(["Label x, size 1, note n, cat x."]);
    expect(told(OWN_STATS + block("override hero.bob", "stats = nil") + scene, context)).toEqual(["Label x, size 1, note n, cat x."]);
  });

  test("as leaving the line out of the definition does, beside a value that stays", (context) => {
    const scene = "scene start\n  {hero.bob.stats.label}, {hero.bob.stats.size}, {hero.bob.stats.deep.note}.\nend\n";
    const cleared = OWN_STATS + block("override hero.bob", "stats { label = nil }");
    const leftOut = OWN_STATS.replace('    label = "b"\n', "");
    expect(told(cleared + scene, context)).toEqual(told(leftOut + scene, context));
    expect(bothContexts(cleared + NAMES, ({ stats }) => stats)).toEqual(bothContexts(leftOut + NAMES, ({ stats }) => stats));
  });

  test("as leaving the line out does, where a block inside another one is emptied", (context) => {
    const scene = "scene start\n  {hero.bob.stats.size}, {hero.bob.stats.deep == nil}, {hero.bob.stats.deep.note}.\nend\n";
    const own = (...inner: string[]) => HERO + block("define hero.eve", "stats {", "  size = 7", "  deep {", ...inner, "  }", "}");
    const nilled = own('    note = "own"') + block("override hero.eve", "stats { deep { note = nil } }");
    const ofEve = scene.replaceAll("bob", "eve");
    expect(told(nilled + ofEve, context)).toEqual(told(own() + ofEve, context));
    const contextOf = (text: string) => (compileScript(text + NAMES).program.context as Tables)["hero"]!["eve"].stats;
    expect(contextOf(nilled)).toEqual(contextOf(own()));
  });

  test.for([
    ["a definition's own value", "override item.axe", "strength = nil", "3 5 9 2"],
    ["a definition's own value in an inner block", "override item.axe", "deep { one = nil }", "4 5 1 2"],
    ["the kind's value", "override item", "luck = nil", "4 nil 9 2"],
    ["the kind's value in an inner block", "override item", "deep { two = nil }", "4 5 9 nil"],
  ] as const)("in a block that a definition writes in part, for %s", ([, head, line, read], context) => {
    const kind = block("define item", "stats {", "  strength: any = 3", "  luck: any = 5", "  deep {", "    one: any = 1", "    two: any = 2", "  }", "}");
    const items = kind + block("define item.axe", "stats {", "  strength = 4", "  deep { one = 9 }", "}");
    const change = block(head, "stats {", `  ${line}`, "}");
    const scene = "scene start\n  {item.axe.stats.strength} {item.axe.stats.luck} {item.axe.stats.deep.one} {item.axe.stats.deep.two}\nend\n";
    for (const text of [items + change, change + items]) expect(told(text + scene, context)).toEqual([read]);
  });

  test("in what a property holds, together with what the kind changes there", (context) => {
    const items = "define weapon { power = 1, weight = 3, reach = 2 }\ndefine weapon.axe { power = 4 }\ndefine bag { item = weapon.axe }\ndefine bag.one { }\n";
    const ofKind = block("override bag", "item { weight = 7, power = 8 }");
    const ofOne = block("override bag.one", "item { power = nil }");
    const scene = "scene start\n  {bag.one.item.power} {bag.one.item.weight} {bag.one.item.reach}; {bag.item.power} {bag.item.weight}; {weapon.axe.power}.\nend\n";
    for (const text of [items + ofKind + ofOne, ofOne + ofKind + items]) expect(told(text + scene, context)).toEqual(["nil 7 2; 8 7; 4."]);
  });

  test("while an empty table shows what it inherits, from which `nil` removes nothing", (context) => {
    const empty = HERO.replace("define hero.bob {\n", "define hero.bob {\n  stats = {}\n");
    const scene = "scene start\n  {hero.bob.stats.size}, {hero.bob.stats.deep == nil}.\nend\n";
    expect(told(empty + scene, context)).toEqual(["1, false."]);
    for (const inner of ["stats { size = nil }", "stats { deep { more = nil } }"]) {
      expect(told(empty + block("override hero.bob", inner) + scene, context)).toEqual(["1, false."]);
    }
    const inside = empty.replace("stats = {}", 'stats { label = "b", deep = {} }');
    const cleared = block("override hero.bob", "stats { label = nil, deep = { more = nil } }");
    expect(told(inside + cleared + scene, context)).toEqual(["1, false."]);
  });

  test("where several blocks empty it, in any order", (context) => {
    const scene = "scene start\n  {hero.bob.stats.label}, {hero.bob.stats.deep.note}, {hero.cat.stats.size}, {hero.cat.stats.deep.more}.\nend\n";
    const own = (inner: string) => HERO.replace("define hero.bob {\n", `define hero.bob {\n  stats { ${inner} }\n`);
    const label = block("override hero.bob", "stats { label = nil }");
    const deep = block("override hero.bob", "stats { deep = { note = nil } }");
    const both = own('label = "b", deep = { note = "own" }');
    const written = block("override hero.bob", 'stats { label = "b", deep = { note = nil } }');
    for (const text of [both + label + deep, both + deep + label, own('label = "b", deep = { note = nil }') + label, HERO + written + label]) {
      expect(told(text + scene, context)).toEqual(["x, n, 1, 2."]);
    }
  });

  test("and a block that only the definition declares stays a table", (context) => {
    const bag = HERO.replace("define hero.bob {\n", "define hero.bob {\n  declare bag { gold = 5 }\n");
    const scene = "scene start\n  Gold {hero.bob.bag.gold}.\nend\n";
    expect(told(bag + block("override hero.bob", "bag { gold = nil }") + scene, context)).toEqual(["Gold nil."]);
    expect(told(HERO.replace("define hero.bob {\n", "define hero.bob {\n  declare bag { gold = nil }\n") + scene, context)).toEqual(["Gold nil."]);
  });

  test("for a `store` property, which starts with the kind's first value again", (context) => {
    const hero = HERO.replace('  title = "Sir"', '  store title = "Sir"');
    const scene = 'scene start\n  Bob {hero.bob.title}, Cat {hero.cat.title}.\n  & hero.title = "Lord"\n  Bob {hero.bob.title}, Ann {hero.ann.title}.\nend\n';
    const cleared = hero + block("override hero.bob", "title = nil");
    expect(told(cleared + scene, context)).toEqual(["Bob Sir, Cat Sir.", "Bob Sir, Ann Sir."]);
    expect(told(cleared + block("override hero", 'title = "Dame"') + scene, context)).toEqual(["Bob Dame, Cat Dame.", "Bob Dame, Ann Dame."]);
  });

  test("where only the definition itself has the property, which then reads nil", (context) => {
    const hero = HERO.replace("define hero.bob {\n", 'define hero.bob {\n  declare pet: string? = "Rex"\n');
    const cleared = hero + block("override hero.bob", "pet = nil");
    expect(bothContexts(cleared + NAMES, ({ pet }) => pet)).toEqual({});
    expect(told(`${cleared}scene start\n  Pet {hero.bob.pet}, {hero.cat.pet}.\nend\n`, context)).toEqual(["Pet nil, nil."]);
  });

  test.for([
    ["a list", 'x = { "a", "b" }'],
    ["a table", "x = { size = 1 }"],
    ["a reference", "x = hero.ann"],
    ["a function", "x = function() return 1 end"],
    ["a method", "x() return 1 end"],
    ["a variable", "x = base"],
  ])("where its own value is %s", ([, property], context) => {
    const kind = HERO.replace('  title = "Sir"', '  x: any = "kind"\n  title = "Sir"');
    const hero = `store base = 3\n${kind.replace('  title = "Dr"', `  title = "Dr"\n  ${property}`)}`;
    const cleared = hero + block("override hero.bob", "x = nil");
    expect(bothContexts(cleared + NAMES, ({ x }) => x)).toEqual({ $default: "kind", ann: "kind", bob: "kind", cat: "kind" });
    const scene = 'scene start\n  Bob {hero.bob.x == "kind"}, Cat {hero.cat.x == "kind"}.\nend\n';
    expect(told(hero + scene, context)).toEqual(["Bob false, Cat false."]);
    expect(told(cleared + scene, context)).toEqual(["Bob true, Cat true."]);
  });

  test("under a key the story computes", (context) => {
    const override = `store word = "nick"\n${block("override hero.bob", '[word .. "name"] = nil')}`;
    expect(told(HERO + override + NAMES, context)).toEqual(["Hero Al, Ann Al, Bob Al, Cat Al."]);
  });

  test("below a call that sets the property again", (context) => {
    const touch = 'function touch(t)\n  local u = t\n  u.nickname = "again"\n  u.stats.label = "again"\n  return 1\nend\n';
    const override = block("override hero.bob", "nickname = nil", "stats {", "  label = nil", "  size = 8", "}");
    const scene = 'scene start\n  {hero.bob.nickname} {hero.bob.stats.label == "again"} {hero.bob.stats.size}.\nend\n';
    expect(told(`${touch}${OWN_STATS}store done = touch(hero.bob)\n${override}${scene}`, context)).toEqual(["Al false 8."]);
  });

  test("and a save and its load keep what the scene writes after it", (context) => {
    const hero = HERO.replace('  title = "Sir"', '  store title = "Sir"');
    const scene = 'scene start\n  Bob {hero.bob.title} {hero.bob.nickname}.\n  & hero.bob.title = "Own"\n  Bob {hero.bob.title} {hero.bob.nickname}.\n  Cat {hero.cat.title}.\n  & hero.bob.title = nil\n  Bob {hero.bob.title}.\nend\n';
    const text = hero + block("override hero.bob", "nickname = nil", "title = nil") + scene;
    const expected = ["Bob Sir Al.", "Bob Own Al.", "Cat Sir.", "Bob Sir."];
    for (const at of expected.keys()) {
      const { story } = makeRuntimeStoryFromSource(text, context);
      story.ChoosePathString("start");
      const read = (from: typeof story) => (from.Continue() ?? "").trim();
      const before = expected.slice(0, at).map(() => read(story));
      const loaded = makeRuntimeStoryFromSource(text, context).story;
      loaded.state.LoadJson(story.state.toJson());
      expect([...before, ...expected.slice(at).map(() => read(loaded))]).toEqual(expected);
    }
  });

  test("added, changed and removed in a running program, as in a new one", () => {
    const session = programSession(OWN_STATS + NAMES);
    const values = (program: SparkProgram) => ({
      compiled: readBy(program.context as Tables, ({ nickname, stats }) => [nickname, stats]),
      running: readBy(live(program), ({ nickname, stats }) => [nickname, stats]),
    });
    const step = (before: string, after: string) => {
      session.edit(before, after);
      const now = values(session.program);
      expect(now).toEqual(values(compileScript(session.text).program));
      expect(now.running).toEqual(now.compiled);
      expect(now.running["cat"]).toEqual(now.running["bob"]);
      return now.running["bob"];
    };
    const own = { label: "b", size: 7, deep: { note: "own", more: 2 } };
    expect(step("scene start", `${block("override hero.bob", "nickname = nil")}scene start`)).toEqual(["Al", own]);
    expect(step('nickname: string? = "Al"', 'nickname: string? = "Ali"')).toEqual(["Ali", own]);
    expect(step("nickname = nil", 'nickname = "Rob"')).toEqual(["Rob", own]);
    expect(step('nickname = "Rob"', "nickname = (nil)")).toEqual(["Ali", own]);
    expect(step("nickname = (nil)", "stats { label = nil }")).toEqual(["Bob", { ...own, label: "x" }]);
    expect(step("stats { label = nil }", "stats { size = nil }")).toEqual(["Bob", { ...own, size: 1 }]);
    expect(step(block("override hero.bob", "stats { size = nil }"), "")).toEqual(["Bob", own]);
  });
});

describe("`nil` that removes nothing in one definition leaves its values as they are (I-4299)", () => {
  test.each(["define hero.dan", "override hero.ann", "replace hero.bob"])("in `%s`", (head) => {
    const name = head.split(".")[1]!;
    for (const nil of NILS) {
      const { program } = compileScript(HERO + block(head, `nickname = ${nil}`, `stats { label = ${nil} }`) + NAMES);
      expect(errorsOf(program)).toEqual([]);
      for (const tables of [program.context as Tables, live(program)]) {
        expect(tables["hero"]![name]).toMatchObject({ nickname: "Al", title: "Sir", stats: { label: "x", size: 1, deep: { note: "n", more: 2 } } });
      }
    }
  });

  test("while a table of a list is a whole value", () => {
    const { program } = compileScript(HERO.replace("  title = \"Sir\"", "  steps = { { label = \"a\" } }\n  title = \"Sir\"") + block("override hero.bob", "steps = { { label = nil, size = 1 } }") + NAMES);
    expect(errorsOf(program)).toEqual([]);
    for (const tables of [program.context as Tables, live(program)]) expect(tables["hero"]!["bob"].steps).toEqual([{ size: 1 }]);
  });
});

test("`nil` in what `new` is given is no entry: it has no report and removes nothing (I-4299)", async (context) => {
  const given = "{ title = nil, nickname = nil, stats = nil }";
  const shown = "{made.title}, {made.nickname}, {made.stats.size}.";
  const text = `${HERO}scene start
  & local made = new hero ${given}
  ${shown}
  & made = new hero.bob ${given}
  ${shown}
  Bob {hero.bob.title}, {hero.bob.nickname}.
end
`;
  expect(told(text, context)).toEqual(["Sir, Al, 1.", "Dr, Bob, 1.", "Bob Dr, Bob."]);
  expect(await reports(text)).toEqual([]);
  expect(await reports(text.replace("title = nil", "title = 5"))).toHaveLength(1);
});

describe("`nil` in a kind that reads its own values is refused (I-4299)", () => {
  const at = ({ diagnostics }: SparkProgram) =>
    Object.values(diagnostics ?? {})
      .flat()
      .filter(({ severity }) => severity === 1)
      .map(({ range: { start, end }, message }) => [`${start.line}:${start.character}-${end.line}:${end.character}`, typeof message === "string" ? message : message.value]);

  test.each([
    ["define animation.fade", INHERITS],
    ["override animation.fade", KEEPS],
    ["override animation", KEEPS],
    ["define theme.dark", INHERITS],
    ["override morph", KEEPS],
    ["override style", KEEPS],
    ["override texteffect", KEEPS],
    ["override theme", KEEPS],
  ])("in `%s`", (head, message) => {
    const { program } = compileScript(block(head, "timing {", "  duration = nil", "}") + NAMES.replace(/\{[^}]*\}/g, "x"));
    expect(at(program)).toEqual([["2:15-2:18", message]]);
  });

  test("with one message at the value, in every such kind", () => {
    const fields = { animation: "keyframes = nil", framing: "zoom = nil", morph: "keyframes = nil", style: "color = nil", texteffect: "keyframes = nil", theme: "color = nil" };
    for (const [kind, field] of Object.entries(fields)) {
      for (const [head, message] of [[`define ${kind}.mine`, INHERITS], [`override ${kind}`, KEEPS]] as const) {
        const { program } = compileScript(block(head, field) + NAMES.replace(/\{[^}]*\}/g, "x"));
        const from = 2 + field.indexOf("nil");
        expect([head, at(program).filter(([place]) => place!.startsWith("1:"))]).toEqual([head, [[`1:${from}-1:${from + 3}`, message]]]);
      }
    }
  });

  test("while a value that is worked out keeps its own message", () => {
    const { program } = compileScript(HERO + block("override hero", "title = 1 + 2") + NAMES);
    expect(at(program).map(([, message]) => message)).toEqual(["Initial value must be a number, string, boolean, or reference"]);
  });
});

describe("`nil` in a block whose name the story computes clears as in a block with a written name (I-4299)", () => {
  const COMPUTED = `store block = "stats"
store sub = "deep"
store calls = 0
function block_name()
  calls = calls + 1
  return "stats"
end
`;
  const OWN = HERO.replace("define hero.bob {\n", 'define hero.bob {\n  stats { label = "b", size = 7, deep = { note = "own", more = 8 } }\n');
  const stats = (name: string) => `{${name}.stats.label}, {${name}.stats.size}, {${name}.stats.deep.note}, {${name}.stats.deep.more}`;
  const SCENE = `scene start\n  ${stats("hero")}; ${stats("hero.bob")}; {calls}.\nend\n`;

  test.for([
    ["the outer block", "[block] = { label = nil, size = 5 }", "nil, 5, n, 2; b, 7, own, 8; 0.", "x, 1, n, 2; x, 5, own, 8; 0."],
    ["the inner block", "stats = { size = 5, [sub] = { note = nil, more = 6 } }", "x, 5, nil, 6; b, 7, own, 8; 0.", "x, 1, n, 2; b, 5, n, 6; 0."],
    ["both blocks", "[block] = { label = nil, [sub] = { note = nil } }", "nil, 1, nil, 2; b, 7, own, 8; 0.", "x, 1, n, 2; x, 7, n, 8; 0."],
    ["a block, by a call that runs once", "[block_name()] = { label = nil, size = 5 }", "nil, 5, n, 2; b, 7, own, 8; 1.", "x, 1, n, 2; x, 5, own, 8; 1."],
  ] as const)("for %s", ([, line, ofKind, ofBob], context) => {
    expect(told(COMPUTED + OWN + block("override hero", line) + SCENE, context)).toEqual([ofKind]);
    expect(told(COMPUTED + OWN + block("override hero.bob", line) + SCENE, context)).toEqual([ofBob]);
  });

  test.for([
    ["takes an item out of numbers with a gap", "items = { [1] = 10, [3] = 30, [4] = 40 }", "[3] = nil", "10, nil, nil, 40", { "1": 10, "4": 40 }],
    ["leaves a list where the gap was the last", "items = { [1] = 10, [3] = 30 }", "[3] = nil", "10, nil, nil, nil", [10]],
    ["leaves a list beside a new item", "items = { [1] = 10, [3] = 30 }", "[3] = nil, [4] = 44", "10, nil, nil, 44", { "1": 10, "4": 44 }],
    ["leaves a list once its name is gone", "items = { 10, 20, a = 5 }", "a = nil", "10, 20, nil, nil", [10, 20]],
    ["leaves a gap in the new numbers of a list, which is replaced whole", "items = { 10, 20, 30 }", "[1] = nil, [2] = 25", "nil, 25, nil, nil", { "2": 25 }],
    ["ends a list, which is replaced whole", "items = { 10, 20, 30 }", "[1] = 11, [2] = nil", "11, nil, nil, nil", [11]],
  ] as const)("and a numbered item that is `nil` %s", ([, own, items, read, held], context) => {
    const kind = "define bag {\n  items: any = {}\n}\n";
    const text = `${kind}${block("define bag.probe", own)}${block("override bag.probe", "items {", ...items.split(", ").map((item) => `  ${item}`), "}")}`;
    const scene = `scene start\n  ${[1, 2, 3, 4].map((n) => `{bag.probe.items[${n}]}`).join(", ")}\nend\n`;
    expect(told(text + scene, context)).toEqual([read]);
    const { program } = compileScript(text + scene);
    expect(program.context?.["bag"]?.["probe"]?.["items"]).toEqual(held);
    expect(live(program)["bag"]!["probe"]["items"]).toEqual(held);
  });

  test.for([
    ["replaces the definition's own list", "{ 1, 2 }", "box { items = { 10, 20 } }", "[2] = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items[2]}", "nil, nil", {}],
    ["replaces that list by a name too", "{ 1, 2 }", "box { items = { 10, 20 } }", "a = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items[2]}", "nil, nil", {}],
    ["replaces the list of the kind", "{ 1, 2 }", "tag = 7", "a = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items[2]}", "nil, nil", {}],
    ["replaces an own list where the kind has names", "{ z = 1 }", "box { items = { 10, 20 } }", "[2] = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items.z}", "nil, 1", { z: 1 }],
    ["leaves a list, which stands instead of the kind's names", "{ z = 1 }", "box { items = { [1] = 10, [3] = 30 } }", "[3] = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items.z}", "10, nil", [10]],
    ["leaves nothing where the kind has a list", "{ 1, 2 }", "box { items = { [2] = 20 } }", "[2] = nil", "{bag.probe.box.items[1]}, {bag.probe.box.items[2]}", "nil, nil", {}],
  ] as const)("and an inner block that holds only `nil` %s", ([, ofKind, own, item, line, read, held], context) => {
    const kind = `define bag {\n  tag: any = 0\n  box {\n    items: any = ${ofKind}\n  }\n}\n`;
    const text = `${kind}${block("define bag.probe", own)}${block("override bag.probe", "box {", "  items {", `    ${item}`, "  }", "}")}`;
    const scene = `scene start\n  ${line}\nend\n`;
    expect(told(text + scene, context)).toEqual([read]);
    const { program } = compileScript(text + scene);
    expect(program.context?.["bag"]?.["probe"]?.["box"]?.["items"]).toEqual(held);
    expect(live(program)["bag"]!["probe"]["box"]["items"]).toEqual(held);
    expect(Object.values(program.diagnostics ?? {}).flat()).toEqual([]);
  });

  test.for([
    ["leaves its list where the gap was the last", "items: any = { [1] = 10, [3] = 30 }", "items = { [3] = nil }", "10, nil, nil", [10]],
    ["leaves its list beside a new item", "items: any = { [1] = 10, [3] = 30 }", "items = { [2] = 22, [3] = nil }", "10, 22, nil", [10, 22]],
    ["leaves its list once the name is gone", "items: any = { 10, 20, a = 5 }", "items = { a = nil }", "10, 20, nil", [10, 20]],
  ] as const)("and a `nil` in the numbers of a kind %s", ([, own, items, read, held], context) => {
    const text = `${block("define bag", own)}define bag.probe {\n}\n${block("override bag", items)}`;
    const scene = `scene start\n  ${[1, 2, 3].map((n) => `{bag.probe.items[${n}]}`).join(", ")}\nend\n`;
    expect(told(text + scene, context)).toEqual([read]);
    const { program } = compileScript(text + scene);
    expect(program.context?.["bag"]?.["probe"]?.["items"]).toEqual(held);
    expect(live(program)["bag"]!["probe"]["items"]).toEqual(held);
  });

  test("and a name that is `nil` has no warning where an earlier `nil` left a list, which it empties", () => {
    const own = "scene start\n  Hi.\nend\n" + block("define bag", "items: any = { 1, 2 }") + block("define bag.probe", "items = { [1] = 10, [3] = 30 }");
    const { program } = compileScript(own + block("override bag.probe", "items = { [3] = nil }") + block("override bag.probe", "items = { a = nil }"));
    expect(live(program)["bag"]!["probe"]["items"]).toEqual({});
    expect(Object.values(program.diagnostics ?? {}).flat()).toEqual([]);
  });

  test("and its warning names no source where the inherited value is a list", () => {
    const own = "scene start\n  Hi.\nend\n" + block("define bag", "items: any = { 1, 2 }") + block("define bag.probe", "items = { b = 1 }");
    const { program } = compileScript(own + block("override bag.probe", "items = { a = nil }"));
    const messages = Object.values(program.diagnostics ?? {}).flat().map(({ message }) => (typeof message === "string" ? message : message.value));
    expect(messages).toEqual(["`nil` changes nothing here: bag `probe` has no `items.a` of its own. Leave this line out."]);
  });

  test("and a definition's own block gives way once nothing is left in it", (context) => {
    const own = HERO.replace("define hero.bob {\n", 'define hero.bob {\n  stats { label = "b" }\n');
    expect(told(COMPUTED + own + block("override hero.bob", "[block] = { label = nil }") + SCENE, context)).toEqual(["x, 1, n, 2; x, 1, n, 2; 0."]);
  });
});

describe("`nil` for a property of the definition that a property holds (I-4299)", () => {
  const WEAPON = "define weapon {\n  power: any = 1\n  weight: any = 3\n  edge: any = { width = 1, length = 8 }\n  marks: any = { 1, 2 }\n}\n";
  const WEAPONS = `${WEAPON}define weapon.axe {\n  power = 4\n  edge = { width = 2, length = 9 }\n}\ndefine weapon.bow { power = 2 }\n`;
  const OWN = "define soldier { equipped = weapon.bow }\ndefine soldier.max { equipped = weapon.axe }\ndefine soldier.ann { equipped = weapon.axe }\n";
  const INHERITED = "define soldier { equipped = weapon.axe }\ndefine soldier.max { }\ndefine soldier.ann { }\n";
  const fields = (name: string) => `{${name}.power} {${name}.weight} {${name}.edge.width} {${name}.edge.length} {${name}.marks[1]}`;
  const SCENE = `scene start\n  ${fields("soldier.max.equipped")} {soldier.max.equipped["$name"]}; ${fields("soldier.ann.equipped")}; ${fields("weapon.axe")}.\nend\n`;
  const UNCHANGED = "4 3 2 9 1; 4 3 2 9 1.";
  const equipped = (...items: string[]) => block("override soldier.max", ...items.map((item) => `equipped { ${item} }`));

  test.for([
    ["its own value", ["power = nil"], "nil 3 2 9 1 axe"],
    ["a value it inherits", ["weight = nil"], "4 nil 2 9 1 axe"],
    ["a value in a block of it", ["edge { width = nil }"], "4 3 nil 9 1 axe"],
    ["a whole block of it", ["edge = nil"], "4 3 nil nil 1 axe"],
    ["an item of its list, which is replaced whole", ["marks { [2] = nil }"], "4 3 2 9 nil axe"],
    ["a value, beside a new one", ["power = nil, weight = 6"], "nil 6 2 9 1 axe"],
  ] as const)("clears %s for that property only", ([, items, read], context) => {
    const change = equipped(...items);
    for (const text of [WEAPONS + OWN + change, change + OWN + WEAPONS, WEAPONS + INHERITED + change, change + INHERITED + WEAPONS]) {
      const scene = items[0] === "edge = nil" ? SCENE.replaceAll("{soldier.max.equipped.edge.width} {soldier.max.equipped.edge.length}", "{soldier.max.equipped.edge} {soldier.max.equipped.edge}") : SCENE;
      expect(told(text + scene, context)).toEqual([`${read}; ${UNCHANGED}`]);
    }
  });

  test.for([
    ["after a value for it", ["power = 9"], ["power = nil"], "nil 3 2 9 1 axe"],
    ["before a value for it", ["power = nil"], ["power = 9"], "9 3 2 9 1 axe"],
    ["before one for another", ["power = nil"], ["weight = nil"], "nil nil 2 9 1 axe"],
    ["before a value for another", ["power = nil"], ["weight = 6"], "nil 6 2 9 1 axe"],
  ] as const)("counts in written order, %s", ([, first, second, read], context) => {
    for (const holders of [OWN, INHERITED]) {
      expect(told(WEAPONS + holders + equipped(...first) + equipped(...second) + SCENE, context)).toEqual([`${read}; ${UNCHANGED}`]);
    }
  });

  test("clears it for every definition that inherits the property, in an `override` of the kind", (context) => {
    const change = block("override soldier", "equipped { power = nil }");
    expect(told(WEAPONS + INHERITED + change + SCENE, context)).toEqual(["nil 3 2 9 1 axe; nil 3 2 9 1; 4 3 2 9 1."]);
    expect(told(WEAPONS + OWN + change + SCENE, context)).toEqual([`4 3 2 9 1 axe; ${UNCHANGED}`]);
  });

  test("while `nil` for the property itself shows the inherited definition again", (context) => {
    for (const first of ["", equipped("power = nil")]) {
      expect(told(WEAPONS + OWN + first + block("override soldier.max", "equipped = nil") + SCENE, context)).toEqual([`2 3 1 8 1 bow; ${UNCHANGED}`]);
    }
  });

  test("and what is written to the definition later still shows for the other properties", (context) => {
    const later = block("override weapon.axe", "power = 5", "weight = 11");
    expect(told(WEAPONS + OWN + equipped("power = nil") + later + SCENE, context)).toEqual(["nil 11 2 9 1 axe; 5 11 2 9 1; 5 11 2 9 1."]);
  });

  test("and the compiled context holds it as the story does", () => {
    const held = { $type: "weapon", $name: "axe" };
    for (const [items, changes] of [
      [["power = nil"], { power: null }],
      [["edge { width = nil }"], { edge: { width: null } }],
      [["power = nil", "weight = nil"], { power: null, weight: null }],
    ] as const) {
      const { program } = compileScript(WEAPONS + OWN + items.map((item) => equipped(item)).join("") + SCENE);
      expect(errorsOf(program)).toEqual([]);
      expect(program.context?.["soldier"]?.["max"]?.["equipped"]).toEqual({ ...held, ...changes });
      expect(live(program)["soldier"]!["max"]["equipped"]).toEqual({ ...held, ...changes });
      expect(program.context?.["soldier"]?.["ann"]?.["equipped"]).toEqual(held);
    }
  });

  test("and a loop over the copy or over a kind skips what is `nil`", (context) => {
    const names = "function names(t)\n  local found = {}\n  for name in pairs(t) do\n    table.insert(found, name)\n  end\n  table.sort(found)\n  return table.concat(found, ' ')\nend\n";
    const kind = "define hero { title = 'A', hp = 5 }\n" + block("override hero", "title = nil");
    const scene = "scene start\n  {names(soldier.max.equipped)}; {names(hero)}; {next(hero)}.\nend\n";
    expect(told(names + WEAPONS + OWN + equipped("power = nil, weight = 6") + kind + scene, context)).toEqual(["weight; hp; hp."]);
  });
});

describe("what `nil` removes leaves nothing that a walk over the table meets (I-4299)", () => {
  const WALK = `function listed(...)
  local out = {}
  for _, entry in ipairs({ ... }) do table.insert(out, entry) end
  table.sort(out)
  return table.concat(out, " ")
end
function pair(k, v)
  return tostring(k) .. "=" .. tostring(v)
end
function walk(t)
  local byPairs, byFor, byNext, byForeach = {}, {}, {}, {}
  for k, v in pairs(t) do table.insert(byPairs, pair(k, v)) end
  for k, v in t do table.insert(byFor, pair(k, v)) end
  local k, v = next(t)
  while k ~= nil do
    table.insert(byNext, pair(k, v))
    k, v = next(t, k)
  end
  table.foreach(t, function(k, v) table.insert(byForeach, pair(k, v)) end)
  local keys, values = {}, {}
  for _, key in ipairs(t:keys()) do table.insert(keys, tostring(key)) end
  for _, value in ipairs(t:values()) do table.insert(values, tostring(value)) end
  local copied = {}
  for k, v in pairs(t:clone()) do table.insert(copied, pair(k, v)) end
  return listed(table.unpack(byPairs)) .. "; " .. listed(table.unpack(byFor)) .. "; " .. listed(table.unpack(byNext)) .. "; " .. listed(table.unpack(byForeach)) .. "; " .. listed(table.unpack(keys)) .. "; " .. listed(table.unpack(values)) .. "; " .. listed(table.unpack(copied)) .. "; " .. #t:pairs()
end
function measure(t)
  local items = {}
  table.foreachi(t, function(i, v) table.insert(items, pair(i, v)) end)
  return #t .. " " .. rawlen(t) .. " " .. table.getn(t) .. " " .. table.maxn(t) .. " " .. table.pack(table.unpack(t)).n .. " " .. #t:ipairs() .. " (" .. table.concat(t, ",") .. ") (" .. listed(table.unpack(items)) .. ")"
end
`;
  const same = (names: string, values: string, pairs: string, count: number) => `${pairs}; ${pairs}; ${pairs}; ${pairs}; ${names}; ${values}; ${pairs}; ${count}`;
  const WEAPON = (marks: string) => `define weapon {\n  power: any = 1\n  marks: any = { 1 }\n}\ndefine weapon.axe {\n  marks = ${marks}\n}\n`;
  const PLACES = [
    ["bag.one.marks", (marks: string) => `define bag {\n  marks: any = ${marks}\n}\ndefine bag.one { }\n`, (body: string) => block("override bag", `marks { ${body} }`)],
    ["bag.one.marks", (marks: string) => `define bag {\n  marks: any = nil\n}\ndefine bag.one {\n  marks = ${marks}\n}\n`, (body: string) => block("override bag.one", `marks { ${body} }`)],
    ["bag.one.item.marks", (marks: string) => `${WEAPON(marks)}define bag { item = weapon.axe }\ndefine bag.one { item = weapon.axe }\n`, (body: string) => block("override bag.one", `item { marks { ${body} } }`)],
    ["bag.one.item.marks", (marks: string) => `${WEAPON(marks)}define bag { item = weapon.axe }\ndefine bag.one { }\n`, (body: string) => block("override bag", `item { marks { ${body} } }`)],
  ] as const;
  const GAP = "{ [1] = 10, [3] = 30, [5] = 50 }";
  const MIXED = "{ 10, 20, 30, a = 5 }";

  test.for([
    ["the first item of a list, which is replaced whole", "{ 10, 20 }", ["[1] = nil"], same("", "", "", 0), "0 0 0 0 0 0 () ()"],
    ["the first item before a gap", GAP, ["[1] = nil"], same("3 5", "30 50", "3=30 5=50", 2), "0 0 0 5 0 0 () ()"],
    ["the items after a gap", GAP, ["[3] = nil, [5] = nil"], same("1", "10", "1=10", 1), "1 1 1 1 1 1 (10) (1=10)"],
    ["an item between others, beside a name", MIXED, ["[2] = nil"], same("1 3 a", "10 30 5", "1=10 3=30 a=5", 3), "1 1 1 3 1 1 (10) (1=10)"],
    ["the numbers beside a name", MIXED, ["[1] = nil, [2] = nil, [3] = nil"], same("a", "5", "a=5", 1), "0 0 0 0 0 0 () ()"],
    ["the first item in one block and the last in another", GAP, ["[1] = nil", "[5] = nil"], same("3", "30", "3=30", 1), "0 0 0 3 0 0 () ()"],
    ["an item that a second block gives back", MIXED, ["[2] = nil", "[2] = 99"], same("1 2 3 a", "10 30 5 99", "1=10 2=99 3=30 a=5", 4), "3 3 3 3 3 3 (10,99,30) (1=10 2=99 3=30)"],
  ] as const)("%s", ([, marks, bodies, walked, measured], context) => {
    for (const [at, define, change] of PLACES) {
      const text = `${WALK}${define(marks)}${bodies.map(change).join("")}scene start\n  {walk(${at})} | {measure(${at})}\nend\n`;
      expect([at, told(text, context)]).toEqual([at, [`${walked} | ${measured}`]]);
    }
  });

  test("a name of a kind, and one of what a property holds", (context) => {
    const text = `${WALK}define hero { title = 'A', hp = 5 }\n${block("override hero", "title = nil")}define weapon { power = 1, weight = 3 }\ndefine weapon.axe { power = 4 }\ndefine bag { item = weapon.axe }\ndefine bag.one { item = weapon.axe }\n${block("override bag.one", "item { power = nil, weight = 6 }")}`;
    expect(told(`${text}scene start\n  {walk(hero)} | {walk(bag.one.item)}\nend\n`, context)).toEqual([`${same("hp", "5", "hp=5", 1)} | ${same("weight", "6", "weight=6", 1)}`]);
  });

  test("and what a scene writes there counts like any other value", (context) => {
    const [, define, change] = PLACES[2];
    const text = `${WALK}${define(MIXED)}${change("[1] = nil, [2] = nil, [3] = nil")}${block("override bag.one", "item { power = nil }")}`;
    const scene = "scene start\n  & bag.one.item.power = 3\n  & table.insert(bag.one.item.marks, 5)\n  {bag.one.item.power} {weapon.axe.power} {measure(bag.one.item.marks)} {#weapon.axe.marks}\nend\n";
    expect(told(text + scene, context)).toEqual(["3 1 1 1 1 1 1 1 (5) (1=5) 3"]);
  });

  test("and a new value beside it counts as if the `nil` was not written", (context) => {
    for (const [at, define, change] of PLACES) {
      const scene = `scene start\n  {walk(${at})} | {measure(${at})}\nend\n`;
      const shown = (body: string) => told(`${WALK}${define(GAP)}${change(body)}${scene}`, context);
      expect([at, shown("[1] = 99, [3] = nil")]).toEqual([at, [`${same("1", "99", "1=99", 1)} | 1 1 1 1 1 1 (99) (1=99)`]]);
      expect([at, shown("[1] = 99")]).toEqual([at, [`${same("1", "99", "1=99", 1)} | 1 1 1 1 1 1 (99) (1=99)`]]);
    }
  });

  test("and in a definition that a held one only inherits, the other values stay", (context) => {
    const definitions = `define gem {\n  color: any = "red"\n  marks: any = ${GAP}\n}\ndefine gem.ruby { }\ndefine weapon {\n  socket: any = gem.ruby\n  tray: any = { best = gem.ruby, size = 2 }\n}\ndefine weapon.axe { }\ndefine bag { item = weapon.axe }\ndefine bag.one { item = weapon.axe }\n`;
    const change = block("override bag.one", "item { socket { marks { [1] = nil } }, tray { best { color = nil } } }");
    const read = "{bag.one.item.socket.color} {measure(bag.one.item.socket.marks)}; {bag.one.item.tray.best.color} {bag.one.item.tray.best.marks[3]} {bag.one.item.tray.size}; {gem.ruby.color} {gem.ruby.marks[1]}";
    for (const text of [definitions + change, change + definitions]) {
      expect(told(`${WALK}${text}scene start\n  ${read}.\nend\n`, context)).toEqual(["red 0 0 0 5 0 0 () (); nil 30 2; red 10."]);
    }
  });

  test("and a numbered property of the definition is not counted either", (context) => {
    const definitions = "define weapon {\n  [1] = 10\n  [2] = 20\n}\ndefine weapon.axe { }\ndefine bag { item = weapon.axe }\ndefine bag.one { item = weapon.axe }\n";
    const text = `${WALK}${definitions}${block("override bag.one", "item { [1] = nil }")}scene start\n  {bag.one.item[1]} {bag.one.item[2]} {measure(bag.one.item)} {bag.one.item:len()} {bag.one.item:remove():len()} {weapon.axe[1]}.\nend\n`;
    expect(told(text, context)).toEqual(["nil 20 0 0 0 0 0 0 () () 0 0 10."]);
  });

  test("while the story's context names an item that is gone from a table with a gap", () => {
    const [, define, change] = PLACES[2];
    const { program } = compileScript(`${define(GAP)}${change("[1] = nil")}scene start\n  Hi.\nend\n`);
    expect(live(program)["bag"]!["one"]["item"]).toEqual({ $type: "weapon", $name: "axe", marks: { "1": null } });
    expect(program.context?.["bag"]?.["one"]?.["item"]).toEqual({ $type: "weapon", $name: "axe", marks: {} });
    const list = compileScript(`${define("{ 10, 20 }")}${change("[2] = nil")}scene start\n  Hi.\nend\n`).program;
    expect(live(list)["bag"]!["one"]["item"]).toEqual({ $type: "weapon", $name: "axe", marks: {} });
    expect(list.context?.["bag"]?.["one"]?.["item"]).toEqual({ $type: "weapon", $name: "axe", marks: {} });
  });
});
