import { describe, expect, test } from "vitest";
import { compileScript, errorsOf, MAIN_URI, programCompiler, warningsOf } from "./programHarness";

const SCENE = ["scene start", "  Hi.", "end", ""];

const script = (...lines: string[]) => [...lines, ...SCENE].join("\n");

const messagesOf = (lines: string[], seedBuiltinsIntoStory = true) => {
  const { program } = compileScript(script(...lines), { seedBuiltinsIntoStory });
  return [...errorsOf(program), ...warningsOf(program)];
};

const missing = (path: string, ...matches: string[]) => {
  const names = matches.map((match) => `\`${match}\``).join(", ");
  const question = matches.length > 0 ? `. Did you mean ${matches.length > 1 ? "one of " : ""}${names}?` : "";
  return `Cannot find item or path named \`${path}\`${question}`;
};

const WARES = [
  "define ware { price = 1, box = { deep = 3 } }",
  "define ware.lamp { price = 2 }",
  "define ware.low as lamp { }",
];

const PLACES: [place: string, before: string[], write: (value: string) => string][] = [
  ["a kind's own block", [], (value) => `define tool { declare c = ${value} }`],
  ["a definition", ["define tool { }"], (value) => `define tool.saw { declare c = ${value} }`],
  ["an override of a kind", ["define tool { c: any = 1 }"], (value) => `override tool { c = ${value} }`],
  ["an override", ["define tool { }", "define tool.saw { declare c: any = 1 }"], (value) => `override tool.saw { c = ${value} }`],
  ["a replace", ["define tool { }", "define tool.saw { declare c: any = 1 }"], (value) => `replace tool.saw { c = ${value} }`],
  ["a table", [], (value) => `define tool { declare c = { a = ${value} } }`],
  ["a list", [], (value) => `define tool { declare c = { ${value} } }`],
  ["a nested block", [], (value) => `define tool { declare c { a = ${value} } }`],
  ["a style", [], (value) => `define style.box { width = ${value} }`],
  ["a theme", [], (value) => `define theme.dark { gap = ${value} }`],
];

describe("a misspelt name after one of the script's own kinds (I-4316)", () => {
  test.each(PLACES)("is reported once in %s", (_place, before, write) => {
    const lines = [...WARES, ...before, write("ware.prcie")];
    expect(messagesOf(lines)).toEqual([[lines.length - 1, missing("ware.prcie", "ware.price")]]);
  });

  test.each([
    ["ware.lamp.prcie", ["ware.lamp.price"]],
    ["ware.low.prcie", ["ware.low.price"]],
    ["ware.box.depe", ["ware.box.deep"]],
    ["ware.lamp.box.depe", ["ware.lamp.box.deep"]],
    ["ware.lmap", ["ware.lamp"]],
    ["ware.nothing", []],
    ["config.assetz", ["config.assets"]],
  ])("reports `%s` in a table", (value, matches) => {
    const lines = [...WARES, `define tool { declare c = { a = ${value} } }`];
    expect(messagesOf(lines)).toEqual([[WARES.length, missing(value, ...matches)]]);
  });

  test("is the one message of a property that holds a number", () => {
    const lines = [...WARES, "define tool { c = 1 }", "define tool.saw { c = ware.prcie }"];
    expect(messagesOf(lines)).toEqual([[4, missing("ware.prcie", "ware.price")]]);
  });

  test("offers every name that is as close", () => {
    const lines = ["define ware { prica = 1, pricb = 2 }", "define tool { declare c = ware.price }"];
    expect(messagesOf(lines)).toEqual([[1, missing("ware.price", "ware.prica", "ware.pricb")]]);
  });

  test("keeps the one message a name nothing declares, a picture and an animation have", () => {
    const read = (value: string) => messagesOf([...WARES, `define tool { declare c = ${value} }`]);
    expect(read("nope.size")).toEqual([[WARES.length, missing("nope.size")]]);
    expect(read("animation.spni")).toEqual([[WARES.length, "Cannot find animation named `spni`"]]);
    expect(read("ware.lamp.prcie")).toEqual([[WARES.length, missing("ware.lamp.prcie", "ware.lamp.price")]]);
  });
});

describe("a name that exists is not reported (I-4316)", () => {
  const value = (path: string) => `define tool { declare c = { a = ${path} } }`;

  test.each([
    ["a definition", [...WARES, value("ware.lamp")]],
    ["a definition further down", [value("ware.lamp"), ...WARES]],
    ["a field an override adds to the kind", [...WARES, "override ware { declare extra = 1 }", value("ware.extra")]],
    ["a field an override further down adds", [...WARES, value("ware.extra"), "override ware { declare extra = 1 }"]],
    ["a field an override adds to a definition", [...WARES, "override ware.lamp { declare extra = 1 }", value("ware.lamp.extra")]],
    ["a parent's field", [...WARES, value("ware.low.price")]],
    ["a field of the kind's own block", [...WARES, value("ware.lamp.box.deep")]],
    ["a method", ["define ware { function describe() return 1 end }", "define ware.lamp { }", value("ware.lamp.describe"), "define tool.saw { declare d = ware.describe }"]],
    ["a method written apart", ["define ware { }", "function ware.describe() return 1 end", value("ware.describe")]],
    ["a field the story assigns", [...WARES, value("ware.extra"), "function _set()", "  ware.extra = 4", "end"]],
    ["a definition's field the story assigns", [...WARES, value("ware.lamp.extra"), "function _set()", "  ware.lamp.extra = 4", "end"]],
    ["a field the story assigns by a computed name", [...WARES, value("ware.extra"), "function _set(k)", "  ware[k] = 4", "end"]],
    ["a field written through a local", [...WARES, value("ware.extra"), "function _set()", "  local w = ware", "  w.extra = 4", "end"]],
    ["a definition's field written through a local", [...WARES, value("ware.lamp.extra"), "function _set()", "  local w = ware.lamp", "  w.extra = 4", "end"]],
    ["a field written through a parameter", [...WARES, value("ware.extra"), "function _set(w)", "  w.extra = 4", "end"]],
    ["a field written through self", ["define ware {", "  function fill()", "    self.extra = 4", "  end", "}", value("ware.extra")]],
    ["a field written through the result of a call", [...WARES, value("ware.extra"), "function _get()", "  return ware", "end", "function _set()", "  _get().extra = 4", "end"]],
    ["a field written through a global", [...WARES, "store w = 1", value("ware.extra"), "function _set()", "  w = ware", "  w.extra = 4", "end"]],
    ["a nested field written through a local", ["define ware { size = { deep = 3 } }", value("ware.size.h"), "function _set()", "  local w = ware", "  w.size.h = 4", "end"]],
    ["a field of a table written through a local", ["define ware { size = { deep = 3 } }", value("ware.size.h"), "function _set()", "  local w = ware", "  w.size = { h = 4 }", "end"]],
    ["a kind that takes any property", ["define ware {", "  ...", "}", "define ware.lamp { }", value("ware.extra"), "define tool.saw { declare d = { ware.lamp.extra } }"]],
    ["a block that takes any property", ["define ware {", "  box {", "    ...", "  }", "}", value("ware.box.extra")]],
    ["a definition of a built-in kind", [value("channel.music"), "define tool.saw { declare d = config.assets }"]],
    ["no definition of a built-in kind", ["define channel.wind { mixer = mixer.none }"]],
    ["a style, whose names are open", ["define style.box { width = 1 }", value("style.box")]],
    ["a layer of a layout", ["layout shop {", "  shelf { text }", "}", value("layer.shelf")]],
  ])("%s", (_name, lines) => {
    expect(messagesOf(lines)).toEqual([]);
    expect(messagesOf(lines, false)).toEqual([]);
  });
});

test("a write through a local hides only the name it writes (I-4316)", () => {
  const lines = [...WARES, "define tool { declare c = { ware.prcie } }", "function _set(k)", "  local w = ware", "  w.price = 4", "  w[k] = 4", "end"];
  expect(messagesOf(lines)).toEqual([[WARES.length, missing("ware.prcie", "ware.price")]]);
});

test("the message follows an edit of the line that writes the field through a local (I-4316)", () => {
  const write = "  w.extra = 4";
  const text = script("define ware { price = 1 }", "define tool { declare c = ware.extra }", "function _set()", "  local w = ware", write, "  print(w)", "end");
  const session = programCompiler({ [MAIN_URI]: text });
  const warnings = () => warningsOf(session.compile().program);
  const change = (version: number, from: number, to: number, replacement: string) => {
    session.compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: { line: 4, character: from }, end: { line: 4, character: to } }, text: replacement }],
    } as never);
    return warnings();
  };
  const seen = [warnings(), change(2, 0, write.length, ""), change(3, 0, 0, write)];
  const fresh = [text, text.replace(write, ""), text].map((written) => warningsOf(compileScript(written, { seedBuiltinsIntoStory: true }).program));
  expect(seen).toEqual([[], [[1, missing("ware.extra")]], []]);
  expect(seen).toEqual(fresh);
});

test("the message follows an edit of the other file that defines the name (I-4316)", () => {
  const OTHER_URI = "inmemory:///other.sd";
  const readers = script("define tool { declare c = ware.lamp }", "define tool.saw { declare d = { ware.lamp.price } }");
  const texts = [
    "define ware { }\ndefine ware.lamp { declare price = 1 }",
    "define ware { }\ndefine ware.lanp { declare price = 1 }",
    "define ware { }\ndefine ware.lamp { declare prcie = 1 }",
    "define ware { }\ndefine ware.lamp { declare prcie = 1 }\nfunction _set()\n  ware.lamp.price = 4\nend",
    "define ware { }\ndefine ware.lamp { declare price = 1 }",
  ];
  const session = programCompiler({ [MAIN_URI]: readers, [OTHER_URI]: `${texts[0]}\n` });
  const warnings = () => warningsOf(session.compile().program);
  const seen = [warnings()];
  texts.slice(1).forEach((text, index) => {
    const before = texts[index]!.split("\n");
    session.compiler.updateDocument({
      textDocument: { uri: OTHER_URI, version: index + 2 },
      contentChanges: [
        { range: { start: { line: 0, character: 0 }, end: { line: before.length - 1, character: before.at(-1)!.length } }, text },
      ],
    } as never);
    seen.push(warnings());
  });
  expect(seen).toEqual([
    [],
    [
      [0, missing("ware.lamp", "ware.lanp")],
      [1, missing("ware.lamp.price", "ware.lanp.price")],
    ],
    [[1, missing("ware.lamp.price", "ware.lamp.prcie")]],
    [],
    [],
  ]);
});
