import { describe, expect, test, vi } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { programListing } from "../programListing";
import { withTypes } from "../typecheck/compiledTypes";
import {
  compileScript,
  errorsOf,
  MAIN_URI,
  programCompiler,
  programSession,
  recordedScript,
  scriptFiles,
  storyRun,
  warningsOf,
  type RecordingContext,
} from "./programHarness";
import { coded } from "../reportText";
import { isUnresolved } from "../missingNames";

vi.setConfig({ testTimeout: 240_000 });

const script = (lines: readonly string[]) => [...lines, ""].join("\n");

const NAMES_NOTHING = coded("unresolved-path", { path: "ware.stand" });
const NAMES_ANOTHER_WRITE = "Expected this to be 'number', but got 'ware'";

const mismatchesOf = async ({ program, compiler }: ReturnType<typeof compileScript>): Promise<[number, string][]> => {
  expect(errorsOf(program)).toEqual([]);
  return warningsOf((await withTypes(compiler, program)).program).filter(([, message]) => message === NAMES_NOTHING || message.startsWith("Expected this to be"));
};

const scene = (line: string) => ["scene start", `  Got ${line}.`, "end"];

const play = (lines: readonly string[], context: RecordingContext) => {
  const { beats, errors } = storyRun(recordedScript(script(lines), context), []);
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

const got = (text: string) => ({ texts: [`Got ${text}.`], errors: [] });

const compile = (lines: readonly string[]) => {
  const { program } = compileScript(script(lines.includes("scene start") ? lines : [...lines, ...scene("it")]));
  expect(errorsOf(program)).toEqual([]);
  return program;
};

const published = (lines: readonly string[]) => {
  const program = compile(lines);
  const { $type, $name, ...context } = program.context!["robot"]!["rob"];
  expect({ $type, $name }).toEqual({ $type: "robot", $name: "rob" });
  const { $type: _type, $name: _name, ...struct } = program.chunks!.tables!.structDefinitions["robot"]!["rob"];
  expect(struct).toEqual(context);
  return context;
};

const SKY = { $type: "image", $name: "sky" };
const startingValue = (program: SparkProgram) =>
  (buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>)["robot"]!["rob"].n;

const SKY_DEFINITION = ["define image.sky {", '  src = "https://example.com/a.svg"', "}"];
const SKY_FILE = {
  uri: "inmemory:///sky.png",
  type: "image",
  name: "sky",
  ext: "png",
  src: "/sky.png",
};
const ROBOT = "define robot { }";
const OWN_MATH = "store math = { pi = 3 }";
const NAMED = "{tostring(robot.rob.n.slot['$type'])} {tostring(robot.rob.n.slot['$name'])}";

const REDEFINED_GAME = coded("redefined-builtin", { definition: "`game`", form: "override game { … }" });

type Row = [name: string, before: string[], value: string, read: string, shown: string];

const shows = (rows: Row[]) =>
  test.for<Row>(rows)("%s", ([, before, value, read, shown], context) => {
    const lines = [...before, ROBOT, `define robot.rob { ${value} }`, ...scene(read)];
    compile(lines);
    expect(play(lines, context)).toEqual(got(shown));
  });

describe("a reference to another definition in a table", () => {
  const kept: [name: string, value: string, read: string, shown: string][] = [
    ["an operator", "n = { slot = image.sky, count = 1 + 2 }", "{tostring(robot.rob.n.count)}", "3"],
    ["a computed key", "n = { slot = image.sky, [k] = 1 }", "{tostring(robot.rob.n.dyn)}", "1"],
    ["a text with a value in it", 'n = { slot = image.sky, label = "x{k}" }', "{robot.rob.n.label}", "xdyn"],
    ["a function", "n = { slot = image.sky, f = function() return 4 end }", "{robot.rob.n.f()}", "4"],
  ];

  shows(
    kept.flatMap(([name, value, read, shown]): Row[] => [
      [`is kept beside ${name} when it is a definition`, ['store k = "dyn"', ...SKY_DEFINITION], value, `${NAMED} ${read}`, `image sky ${shown}`],
      [`is kept beside ${name} when no script defines it`, ['store k = "dyn"'], value, `${NAMED} ${read}`, `image sky ${shown}`],
    ]),
  );

  test.each<[string, string, Record<string, unknown>]>([
    ["an operator", "n = { slot = image.sky, count = 1 + 2 }", { count: 3 }],
    ["a computed key", "n = { slot = image.sky, [k] = 1 }", { dyn: 1 }],
    ["a text with a value in it", 'n = { slot = image.sky, label = "x{k}" }', { label: "xdyn" }],
  ])("is kept beside %s when it is an image file", (_name, value, beside) => {
    const text = script(['store k = "dyn"', ROBOT, `define robot.rob { ${value} }`, ...scene("it")]);
    const { program } = compileScript(text, { files: [...scriptFiles({ [MAIN_URI]: text }), SKY_FILE] as never });
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program).filter(([, message]) => isUnresolved(message))).toEqual([]);
    expect(startingValue(program)).toEqual({ slot: SKY, ...beside });
  });

  test.each([false, true])("is kept beside an operator with the built-ins seeded: %s", (seedBuiltinsIntoStory) => {
    const text = script([ROBOT, "define robot.rob { n = { slot = image.sky, count = 1 + 2 } }", ...scene("it")]);
    const { program } = compileScript(text, { seedBuiltinsIntoStory });
    expect(errorsOf(program)).toEqual([]);
    expect(startingValue(program)).toEqual({ slot: SKY, count: 3 });
  });

  test.each(["n = { slot = image.sky, count = 3 }", "n = { slot = image.sky }"])(
    "is kept in `%s` beside a store that takes the name of its built-in kind",
    (value) => {
      const text = script(["store image = { sky = 1 }", ROBOT, `define robot.rob { ${value} }`, ...scene("it")]);
      const { program } = compileScript(text, { files: [...scriptFiles({ [MAIN_URI]: text }), SKY_FILE] as never });
      expect(errorsOf(program)).toEqual([
        [0, "Duplicate identifier `image`. A builtin define named `image` already exists"],
      ]);
      expect(program.context!["robot"]!["rob"].n.slot).toEqual(SKY);
      expect(program.chunks!.tables!.structDefinitions["robot"]!["rob"].n.slot).toEqual(SKY);
    },
  );

  shows([
    [
      "is kept in nested tables and in a list",
      SKY_DEFINITION,
      "n = { slot = image.sky, deep = { slot = image.sky, c = 1 + 2 }, list = { image.sky, 2 * 2 } }",
      `${NAMED} {robot.rob.n.deep.slot['$name']} {robot.rob.n.deep.c} {robot.rob.n.list[1]['$name']} {robot.rob.n.list[2]}`,
      "image sky sky 3 sky 4",
    ],
    [
      "is kept when it names a definition of the script's own kind",
      [ROBOT.replace("robot", "pet"), "define pet.cat { }"],
      "n = { slot = pet.cat, count = 1 + 2 }",
      `${NAMED} {robot.rob.n.count}`,
      "pet cat 3",
    ],
    [
      "is kept when the kind has a field of the same name",
      ["define pet { cat = 5 }", "define pet.cat { }"],
      "n = { slot = pet.cat, count = 1 + 2 }",
      NAMED,
      "pet cat",
    ],
    [
      "is kept when it names a file by the name of a field its kind has",
      ["override audio { loop = 1 }"],
      "n = { slot = audio.loop, count = 1 + 2 }",
      NAMED,
      "audio loop",
    ],
    [
      "is kept when it names a style by the name of a field the script's own style kind has",
      ['override style { color = "blue" }', 'component color { text "Hi" }', 'define style.color { color = "red" }'],
      "n = { slot = style.color, count = 1 + 2 }",
      NAMED,
      "style color",
    ],
    [
      "is kept when it names an animation by the name of a field the script's own animation kind has",
      ["override animation { declare speed = 3 }", "define animation.speed { timing { duration = 1 } }"],
      "n = { slot = animation.speed, count = 1 + 2 }",
      NAMED,
      "animation speed",
    ],
    [
      "is kept when it names an animation that joins to the letters of an earlier definition and of a field",
      [
        "override animation { declare big_x = 3 }",
        "define animation_big { }",
        "define animation_big.x { }",
        "define animation.big_x { timing { duration = 1 } }",
      ],
      "n = { slot = animation.big_x, count = 1 + 2 }",
      NAMED,
      "animation big_x",
    ],
    [
      "is kept when it names a built-in definition of a kind the script changes",
      ["override color { declare note = 3 }"],
      "n = { slot = color.red, count = 1 + 2 }",
      `${NAMED} {robot.rob.n.count}`,
      "color red 3",
    ],
  ]);

  test.each([
    ["in top-level code", [ROBOT, "define robot.rob { n = { slot = foo.bar, count = 1 + 2 } }"], 1],
    ["beside a function's local", [ROBOT, "function make(own)", "define robot.rob { n = { own = own, slot = foo.bar } }", "end"], 2],
  ] as const)("warns once on a name nothing declares %s", (_place, lines, at) => {
    const { program } = compileScript(script(lines));
    expect(warningsOf(program).filter(([, message]) => isUnresolved(message))).toEqual([
      [at, coded("unresolved-path", { path: "foo.bar" })],
    ]);
  });
});

describe("a dotted name whose first word is a global of the script", () => {
  const BEFORE = ["store cfg = { size = 7 }", "store v = 4", "define settings { size = 5 }"];

  shows([
    ["has the global's value beside an operator", BEFORE, "n = { size = cfg.size, count = v + 1 }", "{robot.rob.n.size} {robot.rob.n.count}", "7 5"],
    ["has it beside a constant", BEFORE, "n = { size = cfg.size, count = 3 }", "{robot.rob.n.size} {robot.rob.n.count}", "7 3"],
    ["has it as the whole value", BEFORE, "n = cfg.size", "{robot.rob.n}", "7"],
    ["has it beside a reference", BEFORE, "n = { slot = image.sky, size = cfg.size }", `${NAMED} {robot.rob.n.size}`, "image sky 7"],
    ["reads a constant's field", ["const cfg = { size = 7 }"], "n = { size = cfg.size }", "{robot.rob.n.size}", "7"],
    ["reads the globals table", BEFORE, "n = { size = _G.v, count = 1 + 2 }", "{robot.rob.n.size}", "4"],
    ["reads a field of a definition", BEFORE, "n = { size = settings.size, count = 1 + 2 }", "{robot.rob.n.size}", "5"],
    ["stays a reference when it is a misspelt name of the script's own kind", ["define pet { }", "define pet.cat { }"], "n = { slot = pet.cta, count = 3 }", `${NAMED} {robot.rob.n.count}`, "pet cta 3"],
    ["stays a reference then beside an operator too", ["define pet { }", "define pet.cat { }"], "n = { slot = pet.cta, count = 1 + 2 }", `${NAMED} {robot.rob.n.count}`, "pet cta 3"],
    ["stays a reference when only a block that runs later adds the field", ["define settings { size = 5 }", "override settings { declare width = 6 }"], "n = { slot = settings.width, count = 1 + 2 }", NAMED, "settings width"],
    ["reads a library's function", BEFORE, "n = { f = math.floor, count = 1 + 2 }", "{robot.rob.n.f(2.5)}", "2"],
  ]);

  test("reads a field of a built-in definition the script writes", (context) => {
    const lines = ["define game { lives = 3 }", ROBOT, "define robot.rob { n = { size = game.lives, count = 1 + 2 } }", ...scene("{robot.rob.n.size}")];
    expect(warningsOf(compile(lines))).toContainEqual([0, REDEFINED_GAME]);
    expect(play(lines, context)).toEqual(got("3"));
  });

  test.each([false, true])("reads a field of a built-in definition the script writes, with the built-ins seeded: %s", (seedBuiltinsIntoStory) => {
    const lines = ["define game { lives = 3 }", ROBOT, "define robot.rob { n = { slot = game.lives, more = game.loading } }", ...scene("it")];
    const { program } = compileScript(script(lines), { seedBuiltinsIntoStory });
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toContainEqual([0, REDEFINED_GAME]);
    expect(startingValue(program)).toEqual({ slot: 3, more: { $type: "game", $name: "loading" } });
  });

  test("reads the global's field beside a definition whose kind and name join to the same letters", (context) => {
    const lines = ["store cfg = { size_big = 7 }", "define cfg_size { }", "define cfg_size.big { }", ROBOT, "define robot.rob { n = { size = cfg.size_big, big = cfg_size.big } }"];
    expect(published(lines)).toEqual({ n: { big: { $type: "cfg_size", $name: "big" } } });
    expect(play([...lines, ...scene("{robot.rob.n.size}")], context)).toEqual(got("7"));
  });

  test.each([
    ["cfg_size.big", "cfg.size_big"],
    ["cfg.size_big", "cfg_size.big"],
  ])("both definitions that join to the same letters stay references, `%s` first", (first, second) => {
    const lines = ["define cfg { size_big = 7 }", "define cfg_size { big = 7 }", `define ${first} { }`, `define ${second} { }`, ROBOT, "define robot.rob { n = { a = cfg.size_big, b = cfg_size.big } }"];
    expect(published(lines)).toEqual({ n: { a: { $type: "cfg", $name: "size_big" }, b: { $type: "cfg_size", $name: "big" } } });
  });

  test("is not published as a reference", () => {
    const lines = (value: string) => [...BEFORE, ROBOT, `define robot.rob { ${value} }`];
    expect(published(lines("n = cfg.size"))).toEqual({});
    expect(published(lines("n = { slot = image.sky, size = cfg.size }"))).toEqual({ n: { slot: SKY } });
    expect(published(lines("n = { slot = image.sky, size = settings.size }"))).toEqual({ n: { slot: SKY } });
  });

  test("hides the value of the parent's field", () => {
    const program = compile([
      "store cfg = { size = 7 }",
      ROBOT,
      "define robot.old { size = 1 }",
      "define robot.rob as old { size = cfg.size }",
    ]);
    expect(Object.keys(program.context!["robot"]!["rob"])).not.toContain("size");
  });

  test.for([
    ["beside a constant", "c = 3", "3"],
    ["beside an operator", "c = 1 + 2", "3"],
  ])("has the global's value %s in a definition a function's local is read by", ([, entry, shown], context) => {
    const lines = [
      "store cfg = { size = 7 }",
      OWN_MATH,
      ROBOT,
      "function make(own)",
      `  define robot.rob { n = { own = own, slot = image.sky, size = cfg.size, pi = math.pi, ${entry} } }`,
      "end",
      "scene start",
      "  & make(2)",
      `  Got {robot.rob.n.own} {robot.rob.n.slot['$name']} {robot.rob.n.size} {robot.rob.n.pi} {robot.rob.n.c}.`,
      "end",
    ];
    const { n } = compile(lines).chunks!.tables!.structDefinitions["robot"]!["rob"];
    expect(n).toEqual({ slot: SKY, ...(entry === "c = 3" ? { c: 3 } : {}) });
    expect(play(lines, context)).toEqual(got(`2 sky 7 3 ${shown}`));
  });
});

describe("a field a definition gains as the story plays", () => {
  const making = (write: string) => [
    "define settings { other = 1 }",
    ROBOT,
    "function make(own)",
    "  define robot.rob { n = { own = own, size = settings.size } }",
    "end",
    "scene start",
    `  & ${write}`,
    "  & make(2)",
    "  Got {robot.rob.n.own} {type(robot.rob.n.size)}.",
    "end",
  ];

  test.for([
    ["settings.size = 5", "2 number"],
    ['settings["size"] = 5', "2 number"],
    ["settings.size, settings.width = 5, 6", "2 number"],
    ["settings.width = 5", "2 table"],
  ] as const)("is read where the script has `%s`", ([write, shown], context) => {
    const lines = making(write);
    compile(lines);
    expect(play(lines, context)).toEqual(got(shown));
  });

  test("is read where a function's local gives it its value", (context) => {
    const lines = making("settings.width = 1").map((line) => (line === "function make(own)" ? `${line}\n  define settings { size = own }` : line));
    lines.splice(0, 1);
    expect(play(lines, context)).toEqual(got("2 number"));
  });

  test("is read for a key the compiler cannot name", (context) => {
    const lines = ['store key = "size"', ...making("settings[key] = 5")];
    compile(lines);
    expect(play(lines, context)).toEqual(got("2 number"));
  });

  test("follows the edits of the statement that writes it and of its neighbours", () => {
    const base = script([
      "define settings { other = 1 }",
      ROBOT,
      "function change()",
      "  local first = 1",
      "  if first == 1 then",
      "    settings.size = 5",
      "  end",
      "  return first",
      "end",
      "define robot.rob { n = { size = settings.size } }",
      ...scene("it"),
    ]);
    const session = programSession(base);
    const edits = [
      ["local first = 1", "local first = 12"],
      ["return first", "return first + 1"],
      ["settings.size = 5", "settings.width = 5"],
      ["local first = 12", "local first = 1"],
      ["settings.width = 5", "settings.size = 5"],
      ["return first + 1", "return first"],
    ] as const;
    let text = base;
    expect(programListing(session.root)).toEqual(programListing(compileScript(base).program.chunks!));
    for (const [before, after] of edits) {
      text = text.replace(before, after);
      expect(programListing(session.edit(before, after)), `${before} to ${after}`).toEqual(
        programListing(compileScript(text).program.chunks!),
      );
    }
  });
});

describe("a write to a local or a parameter that has the name of a kind", () => {
  const PRICED = ["define ware { price = 1 }", "define ware.other {", "  price = ware.stand", "}"];
  const mismatchesIn = (lines: readonly string[]) => mismatchesOf(compileScript(script([...PRICED, ...lines, ...scene("it")])));
  const REPORTED = [[2, NAMES_ANOTHER_WRITE]];

  test.each([
    ["a local", ["function set()", "  local ware = {}", "  ware.stand = 3", "end"]],
    ["a parameter", ["function set(ware)", "  ware.stand = 3", "end"]],
    ["a loop's variable", ["function set(all)", "  for _, ware in all do", "    ware.stand = 3", "  end", "end"]],
    ["a local a closure captures", ["function set()", "  local ware = {}", "  local change = function()", "    ware.stand = 3", "  end", "  change()", "end"]],
    ["a scene's local", ["scene shop", "  & local ware = {}", "  & ware.stand = 3", "end"]],
  ])("is not a write of the kind's field: %s", async (_name, lines) => {
    expect(await mismatchesIn(lines)).toEqual(REPORTED);
  });

  test.each([
    ["beside a local that has closed", ["function set()", "  do", "    local ware = {}", "  end", "  ware.stand = 3", "end"]],
    ["in a closure", ["function set()", "  local change = function()", "    ware.stand = 3", "  end", "  change()", "end"]],
  ])("a write of the kind's field still counts: %s", async (_name, lines) => {
    expect(await mismatchesIn(lines)).toEqual([]);
  });

  test.each([
    ["a function's local", ["function set()", "  local first = 1", "  ware.stand = 3", "  return first", "end"], "  local first = 1", "  local ware = {}"],
    ["a parameter", ["function set(first)", "  ware.stand = 3", "  return first", "end"], "set(first)", "set(ware)"],
    ["a scene's local", ["scene shop", "  & local first = 1", "  & ware.stand = 3", "end"], "& local first = 1", "& local ware = {}"],
  ])("follows an edit that makes and removes %s", async (_name, lines, without, within) => {
    const base = script([...PRICED, ...lines, ...scene("it")]);
    const session = programCompiler({ [MAIN_URI]: base });
    let text = base;
    let version = 1;
    const edit = async (before: string, after: string) => {
      const at = text.indexOf(before);
      const line = text.slice(0, at).split("\n").length - 1;
      const character = at - (text.lastIndexOf("\n", at - 1) + 1);
      version += 1;
      session.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: { line, character }, end: { line, character: character + before.length } }, text: after }],
      } as never);
      text = text.replace(before, after);
      const { program } = session.compile();
      expect(programListing(program.chunks!)).toEqual(programListing(compileScript(text).program.chunks!));
      return mismatchesOf({ program, compiler: session.compiler });
    };
    expect(await mismatchesOf({ ...session.compile(), compiler: session.compiler })).toEqual([]);
    expect(await edit(without, within)).toEqual(REPORTED);
    expect(await edit(within, without)).toEqual([]);
  });
});

describe("a typed property set to a name of the script's own kind that nothing has", () => {
  const WARES = ["define ware { price = 1 }", "define ware.lamp { price = 5 }"];
  const mismatchesWith = (lines: string[]) =>
    mismatchesOf(compileScript(script([...WARES, ...lines, ...scene("it")]), { seedBuiltinsIntoStory: true }));

  test.each(["define ware.other", "override ware.lamp", "replace ware.lamp"])("is reported in `%s`", async (block) => {
    expect(await mismatchesWith([`${block} {`, "  price = ware.stand", "}"])).toEqual([[3, NAMES_NOTHING]]);
  });

  test("is not reported when the script writes a field of that name", async () => {
    expect(await mismatchesWith(["define ware.other {", "  price = ware.stand", "}", "function set()", "  ware.stand = 3", "end"])).toEqual([]);
  });
});

test("a definition starts without a global's field its line has not read yet", () => {
  const program = compile([
    "store cfg = { size = 7 }",
    ROBOT,
    "function make(own)",
    "  define robot.rob { n = { own = own, slot = image.sky, size = cfg.size } }",
    "end",
  ]);
  expect(startingValue(program)).toEqual({ slot: SKY });
});

describe("a library constant in a definition or a store", () => {
  shows([
    ["reads the script's own library", [OWN_MATH], "n = math.pi", "{robot.rob.n}", "3"],
    ["reads it beside a reference", [OWN_MATH], "n = { slot = image.sky, size = math.pi }", `${NAMED} {robot.rob.n.size}`, "image sky 3"],
    ["reads it negated beside a reference", [OWN_MATH], "n = { slot = image.sky, size = -math.pi }", "{robot.rob.n.size}", "-3"],
    ["reads the library where nothing hides it", [], "n = { slot = image.sky, size = math.pi }", "{robot.rob.n.size}", "3.141592653589793"],
  ]);

  const VALUES = "n = math.pi, m = { slot = image.sky, size = math.pi }, o = { size = -math.pi }, p = half";
  const defining = (...before: string[]) => [...before, "store half = math.pi", ROBOT, `define robot.rob { ${VALUES} }`];

  test.each([
    ["a store", OWN_MATH],
    ["a constant", "const math = { pi = 3 }"],
    ["an assignment", "function f()\n  math = { pi = 3 }\nend"],
  ])("is not published where %s hides the library", (_name, own) => {
    expect(published(defining(own))).toEqual({ m: { slot: SKY }, o: {} });
  });

  test("is published where nothing hides the library", () => {
    const { context, chunks } = compile(defining());
    const fields = { n: Math.PI, m: { slot: SKY, size: Math.PI }, o: { size: -Math.PI } };
    expect(context!["robot"]!["rob"]).toMatchObject({ ...fields, p: Math.PI });
    expect(chunks!.tables!.structDefinitions["robot"]!["rob"]).toMatchObject(fields);
  });
});

describe("what an edit elsewhere in the script changes", () => {
  const BODY = [
    ROBOT,
    "define robot.rob { n = { slot = image.sky, size = cfg.size, pi = math.pi } }",
    ...scene("it"),
  ];
  const view = ({ program }: ReturnType<ReturnType<typeof programCompiler>["compile"]>) => ({
    context: program.context!["robot"]!["rob"],
    struct: program.chunks!.tables!.structDefinitions["robot"]!["rob"],
    warnings: warningsOf(program),
  });
  const cold = (text: string) => view(programCompiler({ [MAIN_URI]: text }).compile());

  test.each([
    ["a store of the name", "store cfg = { size = 7 }"],
    ["a definition with the field", "define cfg { size = 7 }"],
    ["a definition of the name", "define cfg.size { }"],
    ["the script's own library", OWN_MATH],
  ])("follows %s being added and removed", (_name, added) => {
    const base = script(BODY);
    const session = programCompiler({ [MAIN_URI]: base });
    let version = 1;
    const edit = (before: string, text: string) => {
      version += 1;
      session.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [
          { range: { start: { line: BODY.length, character: 0 }, end: { line: BODY.length, character: before.length } }, text },
        ],
      } as never);
      return view(session.compile());
    };
    const first = view(session.compile());
    const second = edit("", added);
    expect(second).toEqual(cold(base + added));
    expect(second).not.toEqual(first);
    expect(edit(added, "")).toEqual(first);
  });

  test("follows a definition that joins to the letters of another being added and removed", () => {
    const base = script([
      "define cfg { size_big = 7 }",
      "define cfg_size { }",
      "define cfg_size.big { }",
      ROBOT,
      "define robot.rob { n = { size = cfg.size_big, slot = cfg_size.big } }",
      ...scene("it"),
    ]);
    const added = "define cfg.size_big { }";
    const session = programCompiler({ [MAIN_URI]: base });
    const first = view(session.compile());
    const line = base.split("\n").length - 1;
    const edit = (version: number, before: string, text: string) => {
      session.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: { line, character: 0 }, end: { line, character: before.length } }, text }],
      } as never);
      return view(session.compile());
    };
    const second = edit(2, "", added);
    expect(second).toEqual(cold(base + added));
    expect(second.context.n.size).toEqual({ $type: "cfg", $name: "size_big" });
    expect(first.context.n).toEqual({ slot: { $type: "cfg_size", $name: "big" } });
    expect(edit(3, added, "")).toEqual(first);
  });

  test("follows a changed built-in definition gaining and losing the field", () => {
    const base = script([
      ROBOT,
      "define robot.rob { n = { slot = image.sky, size = game.size } }",
      ...scene("it"),
      "define game {",
      "  other = 1",
      "}",
    ]);
    const line = base.split("\n").indexOf("  other = 1");
    expect(warningsOf(compileScript(base).program)).toContainEqual([line - 1, REDEFINED_GAME]);
    const session = programCompiler({ [MAIN_URI]: base });
    const first = view(session.compile());
    const rename = (version: number, before: string, text: string) => {
      session.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: { line, character: 2 }, end: { line, character: 2 + before.length } }, text }],
      } as never);
      return view(session.compile());
    };
    const second = rename(2, "other", "size");
    expect(second).toEqual(cold(base.replace("other", "size")));
    expect(second.context).not.toEqual(first.context);
    expect(rename(3, "size", "other")).toEqual(first);
  });
});

describe("a property with a type before its value", () => {
  const HEAD = [
    "store cfg = { size = 7 }",
    OWN_MATH,
    "define ware { size = 1 }",
    "define ware.lamp { size = 2 }",
  ];
  type Value = [name: string, type: string, line: (type: string) => string, held: unknown, mismatches: string[]];
  const VALUES: Value[] = [
    ["a store's field", "number", (type) => `size${type} = cfg.size`, 7, []],
    ["a misspelt name of the script's own kind", "number", (type) => `size${type} = ware.stand`, { $type: "ware", $name: "stand" }, [NAMES_NOTHING]],
    ["a library constant the script hides", "number", (type) => `size${type} = math.pi`, 3, []],
    ["a table with a reference and an operator", "any", (type) => `declare art${type} = { slot = image.sky, count = 1 + 2 }`, { slot: SKY, count: 3 }, []],
    ["a table with a reference and an operator", "{ slot: any, count: number }", (type) => `declare art${type} = { slot = image.sky, count = 1 + 2 }`, { slot: SKY, count: 3 }, []],
  ];
  const keyOf = (line: string) => (line.includes("art") ? "art" : "size");

  const seen = async (lines: readonly string[], name: string, key: string) => {
    const { program, compiler } = compileScript(script([...HEAD, ...lines, ...scene("it")]), { seedBuiltinsIntoStory: true });
    const live = buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>;
    return {
      held: live["ware"]![name][key],
      mismatches: await mismatchesOf({ program, compiler }),
      warnings: warningsOf(program),
      context: program.context!["ware"]![name],
      struct: program.chunks!.tables!.structDefinitions["ware"]![name],
    };
  };

  describe.each([
    ["define ware.other", "other"],
    ["override ware.lamp", "lamp"],
    ["replace ware.lamp", "lamp"],
  ])("in `%s`", (header, name) => {
    test.each(VALUES)("%s, typed `%s`, reads as it does without the type", async (_name, type, line, held, mismatches) => {
      const block = (written: string) => seen([`${header} {`, `  ${written}`, "}"], name, keyOf(written));
      const typed = await block(line(`: ${type}`));
      expect(typed.held).toEqual(held);
      expect(typed.mismatches).toEqual(mismatches.map((message) => [HEAD.length + 1, message]));
      expect(typed).toEqual(await block(line("")));
    });
  });

  test.for(VALUES)("in a definition a function builds, %s, typed `%s`, reads as it does without the type", ([, type, line, held], context) => {
    const making = (written: string) => [
      ...HEAD,
      "function make(own)",
      "  define ware.other {",
      "    declare own = own",
      `    ${written}`,
      "  }",
      "end",
      "scene start",
      "  & make(2)",
      keyOf(written) === "art"
        ? "  Got {ware.other.own} {ware.other.art.slot['$name']} {ware.other.art.count}."
        : "  Got {ware.other.own} {type(ware.other.size)} {ware.other.size == 7 or ware.other.size == 3}.",
      "end",
    ];
    const shown = keyOf(line("")) === "art" ? "2 sky 3" : typeof held === "number" ? "2 number true" : "2 table false";
    const [typed, untyped] = [line(`: ${type}`), line("")].map(making);
    expect(errorsOf(compileScript(script(typed!)).program)).toEqual(errorsOf(compileScript(script(untyped!)).program));
    expect(play(typed!, context)).toEqual(got(shown));
    expect(play(untyped!, context)).toEqual(got(shown));
  });

  test.each(["nickname: string? = nil", "nickname = nil"])("beside `%s`, a table of a kind's defaults keeps its reference", (nil) => {
    const program = compile(["define hero {", `  ${nil}`, "  art = { slot = image.sky, count = 1 + 2 }", "  plain = { slot = image.sky }", "}", "define hero.ann { }"]);
    const { hero } = buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>;
    expect(hero!["$default"]).toMatchObject({ art: { slot: SKY, count: 3 }, plain: { slot: SKY } });
    expect(program.context!["hero"]!["$default"].plain).toEqual({ slot: SKY });
  });
});

describe("the line the script wrote for a value known only at run time", () => {
  const linesOf = (...before: string[]) =>
    compile([
      ...before,
      "define ware { price = 1 }",
      "define ware.other { price = cfg.size }",
      "define ware.lamp { price = math.pi }",
      "define ware.shelf { price = 3 }",
    ]).runtimeLines?.["ware"];

  test("is kept for a global's field and for a library constant the script hides", () => {
    expect(linesOf("store cfg = { size = 7 }", OWN_MATH)).toEqual({
      other: { price: "price = cfg.size" },
      lamp: { price: "price = math.pi" },
    });
  });

  test("is not kept for a library constant nothing hides", () => {
    expect(linesOf("store cfg = { size = 7 }")).toEqual({ other: { price: "price = cfg.size" } });
  });
});
