import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkdownCompilerConfig } from "../../src/compiler/types/configTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { compileScript, errorsOf, MAIN_URI, programCompiler, warningsOf } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""];

const script = (...lines: string[]) => [...lines, ...SCENE].join("\n");

const compile = (lines: string[], config: SparkdownCompilerConfig = { seedBuiltinsIntoStory: true }) =>
  compileScript(script(...lines), config).program;

const runningDefinitions = (program: SparkProgram) =>
  buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Record<string, Record<string, any>>;

const fieldAt = (definition: any, path: readonly string[]): unknown =>
  path.reduce((held, key) => (held as Record<string, unknown> | undefined)?.[key], definition);

const CFG = "store cfg = { size = 7 }";
const OWN_MATH = "store math = { pi = 3 }";
const WARE_FIELD = "define ware { size = 7 }";
const WARE_MEMBER = ["define ware { size = 7 }", "define ware.size { }"];

interface Kind {
  name: string;
  path: string[];
  define: (value: string) => string[];
  unread: unknown;
}

const KINDS: Kind[] = [
  { name: "style.box", path: ["width"], define: (value) => [`define style.box { width = ${value} }`], unread: undefined },
  {
    name: "style.box",
    path: ["@hovered", "width"],
    define: (value) => ["define style.box {", `  (@hovered) { width = ${value} }`, "}"],
    unread: undefined,
  },
  {
    name: "animation.zip",
    path: ["timing", "duration"],
    define: (value) => ["define animation.zip {", `  timing { duration = ${value} }`, "}"],
    unread: 0,
  },
  { name: "theme.dark", path: ["gap"], define: (value) => [`define theme.dark { gap = ${value} }`], unread: undefined },
  { name: "framing.sofa", path: ["zoom"], define: (value) => [`define framing.sofa { zoom = ${value} }`], unread: 1 },
  {
    name: "morph.blink",
    path: ["timing", "duration"],
    define: (value) => ["define morph.blink {", '  method = "match"', `  timing { duration = ${value} }`, "}"],
    unread: 0.25,
  },
];

const definitionIn = (from: Record<string, Record<string, any>> | undefined, name: string) => {
  const [kind, own] = name.split(".");
  return from?.[kind!]?.[own!];
};

describe.each(KINDS)("a dotted value in `$name` at $path", ({ name, path, define, unread }) => {
  const read = (before: string[], value: string) => {
    const program = compile([...before, ...define(value)]);
    return {
      program,
      published: fieldAt(definitionIn(program.context, name), path),
      running: fieldAt(definitionIn(runningDefinitions(program), name), path),
      valueErrors: errorsOf(program).filter(([, message]) => !/two keyframes/.test(message)),
    };
  };

  test.each([
    ["the field of a store", [CFG], "cfg.size", 7],
    ["the field of a constant", ["const cfg = { size = 7 }"], "cfg.size", 7],
    ["the field of a kind", [WARE_FIELD], "ware.size", 7],
    ["the field of a definition", ["define ware { size = 1 }", "define ware.lamp { size = 7 }"], "ware.lamp.size", 7],
    ["a field within a store's field", ["store cfg = { box = { size = 7 } }"], "cfg.box.size", 7],
    ["the script's own `math`", [OWN_MATH], "math.pi", 3],
  ])("reads %s as the story runs", (_name, before, value, expected) => {
    const { published, running, valueErrors } = read(before, value);
    expect(running).toBe(expected);
    expect(published).toEqual(unread);
    expect(valueErrors).toEqual([]);
  });

  test("reads the library's constant where nothing hides it", () => {
    const { published, running, valueErrors } = read([], "math.pi");
    expect([published, running]).toEqual([Math.PI, Math.PI]);
    expect(valueErrors).toEqual([]);
  });

  test.each([
    ["a definition whose kind has a field of its name", WARE_MEMBER],
    ["a misspelt name of the script's own kind", ["define ware { price = 1 }"]],
  ])("is a reference for %s", (_name, before) => {
    const { published, running } = read(before, "ware.size");
    const reference = { $type: "ware", $name: "size" };
    expect(published).toEqual(reference);
    expect(running).toEqual(name.startsWith("style") ? undefined : reference);
  });

  test("reports a name the library does not have, where nothing hides the library", () => {
    for (const [value, message] of [
      ["math.pie", "Cannot find item or path named `math.pie`"],
      ["math.floor", "Initial value must be a number, string, boolean, or reference"],
    ] as const) {
      const { program, valueErrors } = read([], value);
      expect(valueErrors.map(([, reported]) => reported)).toEqual([message]);
      expect(warningsOf(program).filter(([, warning]) => warning.includes(value))).toEqual([]);
      expect(read(["store math = { pie = 4, floor = 4 }"], value)).toMatchObject({ running: 4, valueErrors: [] });
    }
  });

  test("is a reference and warned about once for a name nothing declares", () => {
    const { program, published } = read([], "nope.size");
    expect(published).toEqual({ $type: "nope", $name: "size" });
    expect(warningsOf(program).filter(([, message]) => message.includes("nope"))).toEqual([
      [define("").findIndex((line) => line.includes(`${path.at(-1)} =`)), "Cannot find item or path named `nope.size`"],
    ]);
  });

  test.each(["override", "replace"])("reads the field of a store in `%s`", (word) => {
    const block = define("cfg.size").map((line) => line.replace("define", word));
    const program = compile([CFG, ...define("1"), ...block]);
    expect(fieldAt(definitionIn(runningDefinitions(program), name), path)).toBe(7);
    expect(fieldAt(definitionIn(program.context, name), path)).not.toEqual({ $type: "cfg", $name: "size" });
  });

  test("keeps the line the script wrote for a value read as the story runs", () => {
    const [kind, own] = name.split(".");
    const linesWith = (value: string) => read([CFG], value).program.runtimeLines?.[kind!]?.[own!];
    expect(JSON.stringify(linesWith("cfg.size"))).toContain("cfg.size");
    expect(linesWith("math.pi")).toBeUndefined();
    expect(linesWith("ware.size")).toBeUndefined();
  });
});

describe("a value the kind cannot take", () => {
  test.each([
    ["a definition", WARE_MEMBER],
    ["a misspelt name of the script's own kind", ["define ware { price = 1 }", "define ware.lamp { }"]],
  ])("a framing reports a reference to %s", (_name, before) => {
    const messages = errorsOf(compile([...before, "define framing.sofa { zoom = ware.size }"]));
    expect(messages).toContainEqual([2, expect.stringContaining("`zoom` should be a number above zero")]);
  });

  test("a framing checks a library constant only where nothing hides the library", () => {
    const errors = (...before: string[]) => errorsOf(compile([...before, "define framing.sofa { zoom = -math.pi }"]));
    expect(errors()).toEqual([[0, expect.stringContaining("`zoom` should be a number above zero")]]);
    expect(errors(OWN_MATH)).toEqual([]);
  });

  const EFFECT = (value: string) => ["define texteffect.wobble {", `  keyframes { { scale = ${value} } }`, "  timing { duration = 1 }", "}"];
  const LITERAL = "`scale` in a `texteffect` must be a literal value (variables are not supported).";

  test.each([
    ["cfg.size", CFG],
    ["ware.lamp.size", "define ware { }\ndefine ware.lamp { size = 7 }"],
    ["math.pi", OWN_MATH],
  ])("a texteffect refuses `%s`, which is read as the story runs", (value, before) => {
    expect(errorsOf(compile([before, ...EFFECT(value)])).map(([, message]) => message)).toEqual([LITERAL]);
  });

  test("a texteffect reads the library's constant where nothing hides it", () => {
    const program = compile(EFFECT("math.pi"));
    expect(errorsOf(program)).toEqual([]);
    expect(program.context!["texteffect"]!["wobble"].keyframes).toEqual([{ scale: [Math.PI, Math.PI] }]);
  });

  test("a morph reports a field it needs before the story runs", () => {
    const errors = errorsOf(compile(['store cfg = { how = "bend" }', "define morph.blink {", "  method = cfg.how", '  timing { trigger = "change" }', "}"]));
    expect(errors).toEqual([[2, expect.stringMatching(/^A morph needs `method` before the game starts, and `cfg.how` has no value/)]]);
  });
});

describe("other places a dotted value stands", () => {
  test("arithmetic on a library constant follows the script's own library", () => {
    const theme = (...before: string[]) => {
      const program = compile([...before, "define theme.dark { a = 2 * math.pi, b = -math.pi, c = (math.pi + 1) / 2, d = 1 + 2 }"]);
      const { $type: _type, $name: _name, ...published } = program.context!["theme"]!["dark"];
      return { published, running: runningDefinitions(program)["theme"]!["dark"] };
    };
    const { PI } = Math;
    expect(theme().published).toEqual({ a: 2 * PI, b: -PI, c: (PI + 1) / 2, d: 3 });
    expect(theme(OWN_MATH).published).toEqual({ d: 3 });
    expect(theme(OWN_MATH).running).toMatchObject({ a: 6, b: -3, c: 2, d: 3 });
  });

  test("a list and a keyframe hold the value", () => {
    const program = compile([CFG, "define theme.dark { a = { cfg.size, 1 } }", "define animation.zip {", "  keyframes {", "    (from) { opacity = cfg.size }", "    (to) { opacity = 1 }", "  }", "}"]);
    const running = runningDefinitions(program);
    expect(running["theme"]!["dark"].a).toEqual([7, 1]);
    expect(running["animation"]!["zip"].keyframes).toEqual([{ opacity: 7, offset: 0 }, { opacity: 1, offset: 1 }]);
    expect(program.context!["theme"]!["dark"]).not.toHaveProperty("a");
  });

  test("an override of a style keeps the references, variables and fields it writes apart", () => {
    const program = compile([CFG, "store v = 5", ...WARE_MEMBER, "define style.box { width = 1 }", "override style.box { width = cfg.size, height = v, depth = ware.size }"]);
    const reference = { $type: "ware", $name: "size" };
    expect(program.context!["style"]!["box"]).toEqual({ $type: "style", $name: "box", depth: reference });
    const running = runningDefinitions(program)["style"]!["box"];
    expect(running).toMatchObject({ width: 7, height: 5 });
    expect(running).not.toHaveProperty("depth");
  });

  test("a reference that an override writes takes the place of the field a style reads as the story runs", () => {
    const program = compile([CFG, ...WARE_MEMBER, "define style.box { width = cfg.size, height = ware.size }", "override style.box { width = ware.size, height = cfg.size }"]);
    expect(program.context!["style"]!["box"]).toEqual({ $type: "style", $name: "box", width: { $type: "ware", $name: "size" } });
    const running = runningDefinitions(program)["style"]!["box"];
    expect(running).toMatchObject({ height: 7 });
    expect(running).not.toHaveProperty("width");
  });

  test("a picture property set from a store's field is a picture known as the story runs, as a variable is", () => {
    const images = (value: string) => compile(['store bg = string.lower("A.PNG")', 'store cfg = { bg = "a.png" }', `define style.box { background_image = ${value} }`]).styleImages;
    expect(images("cfg.bg")).toEqual(images("bg"));
  });

  test("a store below the definition is reported as the read that failed", () => {
    expect(errorsOf(compile(["define theme.dark { gap = cfg.size }", CFG]))).toEqual([
      [0, "This starting value raised an error when it ran: attempt to index nil with 'size'"],
    ]);
  });
});

describe("a field of a definition or of its kind, in a definition of any other kind (I-4222)", () => {
  const WARES = [
    "define ware {",
    "  price = 1",
    "  weight = 5",
    "  box { deep = 3 }",
    "}",
    "define ware.lamp { price = 2 }",
    "define ware.low as lamp { }",
    "define character.bob { }",
  ];
  const HEADS = [
    ["a kind", ["define tool {"], "$default"],
    ["a definition", ["define tool { }", "define tool.saw {"], "saw"],
    ["an override", ["define tool { }", "define tool.saw { declare c = 0 }", "override tool.saw {"], "saw"],
    ["a replace", ["define tool { }", "define tool.saw { declare c = 0 }", "replace tool.saw {"], "saw"],
  ] as const;

  describe.each(HEADS)("in %s", (_place, head, name) => {
    const read = (value: string) => {
      const program = compile([...WARES, ...head, `  declare c = ${value}`, "}"]);
      return { value: runningDefinitions(program)["tool"]?.[name]?.c, errors: errorsOf(program) };
    };

    test.each([
      ["ware.price", 1],
      ["ware.lamp.price", 2],
      ["ware.lamp.weight", 5],
      ["ware.low.price", 2],
      ["ware.low.weight", 5],
      ["ware.box.deep", 3],
      ["ware.lamp.box.deep", 3],
      ["animation.timing.easing", "ease"],
      ["character.bob.name", ""],
      ["animation.spin.timing.easing", "linear"],
    ])("`%s` is the field's value", (value, expected) => {
      expect(read(value)).toEqual({ value: expected, errors: [] });
    });

    test.each([
      ["ware.lmap.price", ". Did you mean `ware.lamp.price`?"],
      ["ware.lamp.prcie", ". Did you mean `ware.lamp.price`?"],
      ["ware.low.prcie", ". Did you mean `ware.low.price`?"],
      ["ware.lamp.box.depe", ". Did you mean `ware.lamp.box.deep`?"],
      ["ware.lamp.price.x", ""],
      ["nope.a.b", ""],
      ["animation.spin.timnig", ". Did you mean `animation.spin.timing`?"],
      ["animation.timing.easnig", ". Did you mean `animation.timing.easing`?"],
    ])("`%s` is an error, once", (value, question) => {
      const line = WARES.length + head.length;
      expect(read(value).errors).toEqual([[line, `Cannot find item or path named \`${value}\`${question}`]]);
    });
  });

  test.each([
    ["a store's nested field set from an overridden definition", ["define ware { p = 1 }", "override ware { p = 5 }", "store cfg = { a = { b = ware.p } }"], "cfg.a.b", 5],
    ["a field beside the one an override of a built-in definition writes", ["override animation.spin { timing = { duration = 2 } }"], "animation.spin.timing.easing", "linear"],
    ["a kind's default that a definition does not write", ["define animation.wobble { target = { x = 2 } }"], "animation.wobble.timing.easing", "ease"],
  ])("%s is read with no error", (_name, before, value, expected) => {
    const program = compile(["define tool { c = 0 }", ...before, `define tool.saw { c = ${value} }`]);
    expect(runningDefinitions(program)["tool"]!["saw"].c).toBe(expected);
    expect(errorsOf(program)).toEqual([]);
  });

  test("a field a definition gains as the story plays is not an error", () => {
    const errors = (write: string) =>
      errorsOf(compile([...WARES, "define tool { declare c = ware.lamp.extra }", "function _set()", `  ${write}`, "end"]));
    expect(errors("ware.lamp.extra = 4")).toEqual([]);
    expect(errors('ware.lamp["extra"] = 4')).toEqual([]);
    expect(errors("ware.lamp.other = 4")).toEqual([[WARES.length, "Cannot find item or path named `ware.lamp.extra`"]]);
  });

  const readsBox = (box: string) =>
    compile(["define ware { box = { deep = 3 } }", `define ware.lamp { ${box} }`, "define tool { declare c = ware.lamp.box.deep }"]);

  test("the kind's nested table lends a field to one that leaves it out", () => {
    const program = readsBox("box = { wide = 1 }");
    expect(errorsOf(program)).toEqual([]);
    expect(runningDefinitions(program)["tool"]!["$default"].c).toBe(3);
  });

  test("the kind's nested table does not lend a field to a list that replaces it", () => {
    expect(errorsOf(readsBox("box = { 1 }"))).toEqual([[2, "Cannot find item or path named `ware.lamp.box.deep`"]]);
  });
});

describe("what an edit of the name a value reads changes", () => {
  const OTHER_URI = "inmemory:///other.sd";
  const READERS = [
    ...KINDS.filter(({ path }) => path[0] !== "@hovered").flatMap(({ define }) => define("NAME")),
    "define tool { }",
    "define tool.saw { declare c = NAME }",
  ];
  const view = (program: SparkProgram) => ({
    context: ["style", "animation", "theme", "framing", "morph", "tool"].map((kind) => program.context?.[kind]),
    running: runningDefinitions(program),
    diagnostics: Object.entries(program.diagnostics ?? {}).map(([uri, found]) => [
      uri,
      found.map(({ message, range, severity }) => JSON.stringify([range, severity, message])).sort(),
    ]),
    lines: program.runtimeLines,
    morphs: program.morphs,
    images: program.styleImages,
  });

  const EDITS: [name: string, value: string, texts: string[]][] = [
    ["a store", "cfg.size", ["", "store cfg = { size = 7 }", "store cfg = { size = 8 }", "store cfh = { size = 8 }", "store cfg = { size = 8 }", ""]],
    ["a kind's field", "ware.size", ["define ware { other = 1 }", "define ware { size = 1 }", "define ware { sixe = 1 }", "define ware { size = 1 }", ""]],
    ["a definition", "ware.size", ["define ware { size = 1 }", "define ware { size = 1 }\ndefine ware.size { }", "define ware { size = 1 }\ndefine ware.sixe { }", "define ware { size = 1 }"]],
    ["a definition's field", "ware.lamp.size", ["define ware { }", "define ware { }\ndefine ware.lamp { size = 2 }", "define ware { }\ndefine ware.lamp { sixe = 2 }", "define ware { }\ndefine ware.lanp { size = 2 }", "define ware { }\ndefine ware.lamp { size = 2 }", ""]],
    ["a definition's parent", "ware.lamp.size", ["define ware { }\ndefine ware.old { size = 2 }\ndefine ware.new { }\ndefine ware.lamp { }", "define ware { }\ndefine ware.old { size = 2 }\ndefine ware.new { }\ndefine ware.lamp as old { }", "define ware { }\ndefine ware.old { size = 2 }\ndefine ware.new { }\ndefine ware.lamp as new { }", "define ware { }\ndefine ware.old { size = 2 }\ndefine ware.new { }\ndefine ware.lamp as old { }"]],
    ["the script's own library", "math.pi", ["", "store math = { pi = 3 }", "store maths = { pi = 3 }", "store math = { pi = 3 }", ""]],
  ];

  describe.each(["the same file", "another file"])("in %s", (place) => {
    test.each(EDITS)("follows %s as a fresh compile does", (_name, value, texts) => {
      const readers = script(...READERS).replaceAll("NAME", value);
      const files = (written: string): Record<string, string> =>
        place === "the same file" ? { [MAIN_URI]: `${written}\n${readers}` } : { [MAIN_URI]: readers, [OTHER_URI]: `${written}\n` };
      const editedUri = place === "the same file" ? MAIN_URI : OTHER_URI;
      const config = { seedBuiltinsIntoStory: true };
      const session = programCompiler(files(texts[0]!), config);
      const fresh = (written: string) => view(programCompiler(files(written), config).compile().program);
      const seen = [view(session.compile().program)];
      expect(seen[0]).toEqual(fresh(texts[0]!));
      texts.slice(1).forEach((written, index) => {
        const before = texts[index]!.split("\n");
        session.compiler.updateDocument({
          textDocument: { uri: editedUri, version: index + 2 },
          contentChanges: [
            { range: { start: { line: 0, character: 0 }, end: { line: before.length - 1, character: before.at(-1)!.length } }, text: written },
          ],
        } as never);
        seen.push(view(session.compile().program));
        expect(seen.at(-1), `${JSON.stringify(texts[index])} to ${JSON.stringify(written)}`).toEqual(fresh(written));
      });
      expect(seen[1]).not.toEqual(seen[0]);
    });
  });
});
