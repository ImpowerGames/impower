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

describe("`nil` in one definition is refused, and its value stays (I-4299)", () => {
  const at = ({ diagnostics }: SparkProgram) =>
    Object.values(diagnostics ?? {})
      .flat()
      .filter(({ severity }) => severity === 1)
      .map(({ range: { start, end }, message }) => [`${start.line}:${start.character}-${end.line}:${end.character}`, typeof message === "string" ? message : message.value]);

  test.each([
    ["define hero.dan", INHERITS, "Al"],
    ["override hero.ann", KEEPS, "Al"],
    ["override hero.bob", KEEPS, "Bob"],
    ["replace hero.bob", INHERITS, "Al"],
  ])("in `%s`", (head, message, kept) => {
    const line = HERO.split("\n").length;
    const name = head.split(".")[1]!;
    for (const nil of NILS) {
      const { program } = compileScript(HERO + block(head, `nickname = ${nil}`) + NAMES);
      expect(at(program)).toEqual([[`${line}:13-${line}:${13 + nil.length}`, message]]);
      for (const tables of [program.context as Tables, live(program)]) expect(tables["hero"]![name].nickname).toBe(kept);
    }
  });

  test("also in a block and in a table, beside values that are kept", () => {
    const line = HERO.split("\n").length;
    for (const [open, close] of [["stats {", "}"], ["stats = {", "}"]] as const) {
      const { program } = compileScript(HERO + block("override hero.bob", open, "  label = nil :: any,", "  size = 7", close) + NAMES);
      expect(at(program)).toEqual([[`${line + 1}:12-${line + 1}:22`, KEEPS]]);
      for (const tables of [program.context as Tables, live(program)]) expect(tables["hero"]!["bob"].stats).toEqual({ label: "x", size: 7, deep: { note: "n", more: 2 } });
    }
  });

  test("but not in a table of a list, which is a whole value", () => {
    const { program } = compileScript(HERO.replace("  title = \"Sir\"", "  steps = { { label = \"a\" } }\n  title = \"Sir\"") + block("override hero.bob", "steps = { { label = nil, size = 1 } }") + NAMES);
    expect(at(program)).toEqual([]);
    for (const tables of [program.context as Tables, live(program)]) expect(tables["hero"]!["bob"].steps).toEqual([{ size: 1 }]);
  });

  test.each([
    ["define animation.fade", INHERITS],
    ["override animation.fade", KEEPS],
    ["override animation", KEEPS],
    ["define theme.dark", INHERITS],
    ["override morph", KEEPS],
    ["override style", KEEPS],
    ["override texteffect", KEEPS],
    ["override theme", KEEPS],
  ])("and in `%s`, whose kind reads its own values", (head, message) => {
    const { program } = compileScript(block(head, "timing {", "  duration = nil", "}") + NAMES.replace(/\{[^}]*\}/g, "x"));
    expect(at(program)).toEqual([["2:15-2:18", message]]);
  });

  test("and in `override framing`, beside what it says of a wrong zoom", () => {
    expect(at(compileScript(block("override framing", "zoom = nil")).program)).toContainEqual(["1:9-1:12", KEEPS]);
  });

  test("while a value that is worked out keeps its own message", () => {
    const { program } = compileScript(HERO + block("override hero", "title = 1 + 2") + NAMES);
    expect(at(program).map(([, message]) => message)).toEqual(["Initial value must be a number, string, boolean, or reference"]);
  });
});
