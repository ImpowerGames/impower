import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { compileTyped, newTypeChecks } from "./compiledTypes";

const MODES = ["strict", "nonstrict", "nocheck"] as const;
type ModeName = (typeof MODES)[number];

const fileIn = (mode: ModeName, text: string) => `---\ntypecheck: ${mode}\n---\n${text}\nscene start\n  Hi.\nend\n`;

const typesOf = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ range: { start, end }, message }) => `${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`);

const warningsIn = async (mode: ModeName, text: string): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: fileIn(mode, text) });
  return typesOf((await compileTyped(compiler, MAIN_URI)).program);
};

const linesAbove = (text: string, needle: string) => text.slice(0, text.indexOf(needle)).split("\n").length - 1;

const moved = (warnings: readonly string[], lines: number) =>
  warnings.map((warning) => warning.replace(/^(\d+):(\d+)-(\d+):/, (_, from, column, to) => `${Number(from) + lines}:${column}-${Number(to) + lines}:`));

const BODY = '    nope()\n    local x: number = "a"\n    hp = "b"\n    return x\n  end';
const STORE = "store hp: number = 1\n";

const FORMS: [string, string][] = [
  ["function greet()", "function greet()"],
  ["greet()", "greet()"],
  ["greet = function()", "greet = function()"],
];

const HEADERS: [string, string][] = [
  ["define hero", "define hero"],
  ["define hero.ann", "define hero {}\ndefine hero.ann"],
  ["override hero.ann", "define hero {}\ndefine hero.ann {}\noverride hero.ann"],
];

describe.each(MODES)("a function in a definition is checked as one outside it in %s", (mode) => {
  const outside = `${STORE}function greet()\n${BODY}`;
  test.each(HEADERS.flatMap(([header, opening]) => FORMS.map(([form, start]) => [header, form, `${STORE}${opening} {\n  ${start}\n${BODY}\n}`])))(
    "%s, %s",
    async (_header, _form, text) => {
      const expected = await warningsIn(mode, outside);
      expect(expected).toHaveLength({ strict: 3, nonstrict: 1, nocheck: 0 }[mode]);
      expect(await warningsIn(mode, text)).toEqual(moved(expected, linesAbove(text, "nope()") - linesAbove(outside, "nope()")));
    },
  );
});

const inHero = (...lines: string[]) => `define hero {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const unknown = (text: string, name: string) => {
  const line = linesAbove(text, name) + 3;
  const start = text.split("\n")[line - 3]!.indexOf(name);
  return `${line}:${start}-${line}:${start + name.length} Unknown global '${name}'; consider assigning to it first`;
};

const mismatch = (at: string, expected: string, found: string) => `${at} Expected this to be '${expected}', but got '${found}'`;

describe("the body gets the warnings the same body has outside the definition", () => {
  test.each([
    ["a declared result", "(): number", 'return "x"'],
    ["typed parameters", "(who: string, ...: number)", "local a: number = who\n    local b: string = ...\n    return a, b"],
    ["type parameters", "<T>(x: T): number", 'local y: T = x\n    return y and "s"'],
    ["a parameter without a type", "(x)", "return x.y + 1"],
    ["a call of the file's function", "()", "return say(1)"],
    ["a type of the file", "()", 'local mood: Mood = "sad"\n    return mood'],
    ["a store with a type", "()", 'gold = "x"\n    return gold'],
    ["a store without a type", "()", 'silver = "x"\n    return silver'],
    ["a global of its own", "()", 'x = 1\n    x = "s"\n    return x'],
    ["a function inside it", "()", "function inner() return nope end\n    return inner()"],
    ["a syntax error", "()", "local x: = 1\n    nope()\n    x + 1"],
  ])("%s", async (_name, header, body) => {
    const above = 'type Mood = "calm" | "angry"\nstore gold: number = 1\nstore silver = 1\nfunction say(who: string)\n  return who\nend\n';
    const written = `greet${header}\n    ${body}\n  end\n`;
    const outside = `${above}  function ${written}`;
    for (const mode of ["strict", "nonstrict"] as const) {
      const expected = moved(await warningsIn(mode, outside), 1);
      if (mode === "strict") expect(expected).not.toEqual([]);
      expect(await warningsIn(mode, `${above}${inHero(`function ${written}`)}`)).toEqual(expected);
    }
  });
});

test("`self`, the definitions and the parameters cause no warning", async () => {
  const text = `${inHero(
    'name = "Ann"',
    "function greet(who: string)",
    "  self.name = who",
    "  self.count = 3",
    "  return self:other(1) .. self.bag.size .. hero.name",
    "end",
    "other(n)",
    "  local function again() return self.name end",
    "  return again() .. n",
    "end",
  )}`;
  for (const mode of MODES) expect(await warningsIn(mode, text)).toEqual([]);
});

test("`self` is unknown in a function that is a property's value, as in a function outside a definition", async () => {
  const text = inHero("value = function() return self end");
  for (const mode of ["strict", "nonstrict"] as const) expect(await warningsIn(mode, text)).toEqual([unknown(text, "self")]);
  expect(await warningsIn("strict", inHero("value = function(self) return self end"))).toEqual([]);
});

test("the bare name of the definition's own members is unknown in its functions", async () => {
  const text = inHero('rank = "Dr"', "function first() return 1 end", "function second()", "  first()", "  second()", "  return rank", "end");
  expect(await warningsIn("strict", text)).toEqual(
    ["first", "second", "rank"].map((name, i) => `${7 + i}:${i < 2 ? 4 : 11}-${7 + i}:${(i < 2 ? 4 : 11) + name.length} Unknown global '${name}'; consider assigning to it first`),
  );
});

describe("a function anywhere in a property's value is checked", () => {
  test.each([
    ["a block", ["sub {", "  greet = function() nope() end", "}"]],
    ["a block in a block", ["sub {", "  inner { greet = function() nope() end }", "}"]],
    ["a list item", ["sub { 1, function() nope() end }"]],
    ["a table", ["sub = { greet = function() nope() end }"]],
    ["a parenthesised key", ["(on greet) = function() nope() end"]],
    ["a bracket key", ['["greet"] = function() nope() end']],
    ["beside a property with a type", ["hp: number = 1", "greet = function() nope() end"]],
    ["whose type cannot be read", ["greet: number | = function() nope() end"]],
  ])("%s", async (_name, lines) => {
    const text = inHero(...lines);
    expect(await warningsIn("nonstrict", text)).toEqual([unknown(text, "nope")]);
    expect(await warningsIn("nocheck", text)).toEqual([]);
  });
});

test.each([
  ["a property with a type", ["greet: any = function()", "  nope()", "end"]],
  ["a level whose values have a type", ["...: any", "greet = function()", "  nope()", "end"]],
  ["a block in such a level", ["...: any", "sub {", "  greet = function()", "    nope()", "  end", "}"]],
])("a function in %s is reported once", async (_name, lines) => {
  const text = inHero(...lines);
  for (const mode of ["strict", "nonstrict"] as const) expect(await warningsIn(mode, text)).toEqual([unknown(text, "nope")]);
});

describe.each<[string, (...body: string[]) => string]>([
  ["a method", (...body) => inHero("greet()", ...body.map((line) => `  ${line}`), "end")],
  ["a nested function", (...body) => inHero("function greet()", "local function inner()", ...body, "end", "return inner()", "end")],
  ["a function in a table", (...body) => inHero("moods = {", "greet = function()", ...body, "end,", "}")],
])("%s of a definition knows the names of the program", (_place, written) => {
  const at = (text: string, needle: string, shown: string) => {
    const line = linesAbove(text, needle);
    const start = text.split("\n")[line]!.indexOf(needle) + needle.indexOf(shown);
    return `${line + 3}:${start}-${line + 3}:${start + shown.length}`;
  };

  test("a store without a type holds its first value's type", async () => {
    const text = `store gold = 5\n${written('gold = "none"', "gold = 7")}`;
    expect(await warningsIn("strict", text)).toEqual([mismatch(at(text, 'gold = "none"', '"none"'), "number", "string")]);
    expect(await warningsIn("nonstrict", text)).toEqual([]);
  });

  test.each([
    ["nil", ['held = "door"', "held = 3"]],
    ["{}", ["held.coins = 1", 'held = "none"']],
  ])("a store that starts as %s takes any value", async (first, body) => {
    expect(await warningsIn("strict", `store held = ${first}\n${written(...body)}`)).toEqual([]);
  });

  test("a definition of a kind is known by its path only", async () => {
    const thing = 'define character.thing {\n  name = "T"\n}\n';
    const bare = `${thing}${written("return thing")}`;
    expect(await warningsIn("strict", bare)).toEqual([`${at(bare, "return thing", "thing")} Unknown global 'thing'; consider assigning to it first`]);
    expect(await warningsIn("strict", `${thing}${written("return character.thing")}`)).toEqual([]);
  });
});

test("a value with a type is checked strictly, and a function beside it in the file's mode", async () => {
  const text = inHero('hp: number = "x"', "greet: any = function()", '  local a: number = "a"', "end", "function other()", '  local b: number = "b"', "end");
  const typed = [mismatch("4:15-4:18", "number", "string"), mismatch("6:22-6:25", "number", "string")];
  expect(await warningsIn("nonstrict", text)).toEqual(typed);
  expect(await warningsIn("strict", text)).toEqual([...typed, mismatch("9:22-9:25", "number", "string")]);
});

test("a kind that takes no functions reports only that", async () => {
  expect(await warningsIn("strict", "define style.box {\n  function a() nope() end\n  b = function() nope() end\n}\n")).toEqual([]);
});

const NESTED = ["define foe {", "  function greet()", "    local s: string = p", "    return near .. nope", "  end", "}"];

describe("a definition written in a function is checked with the names around it", () => {
  test.each([
    ["a function", `function make(p: number)\n  local near = "n"\n${NESTED.join("\n")}\nend\n`],
    ["a function value of a scene", `scene one\n  & local make = function(p: number)\n  local near = "n"\n${NESTED.join("\n")}\nend\nend\n`],
    ["a definition's function", inHero("function make(p: number)", '  local near = "n"', ...NESTED, "end")],
  ])("%s", async (_name, text) => {
    const line = linesAbove(text, "local s") + 3;
    const start = text.split("\n")[line - 3]!.indexOf("= p") + 2;
    const wrong = mismatch(`${line}:${start}-${line}:${start + 1}`, "string", "number");
    expect(await warningsIn("strict", text)).toEqual([wrong, unknown(text, "nope")]);
    expect(await warningsIn("nonstrict", text)).toEqual([unknown(text, "nope")]);
    expect(await warningsIn("nocheck", text)).toEqual([]);
  });
});

describe("the typed properties of a definition written in a definition's function are checked as in a function outside one", () => {
  const inner = ["define inner {", '  hp: number = "x"', "  limit: number = top", "}"];
  const indented = (...lines: string[]) => lines.map((line) => `  ${line}`);
  const outside = `function greet(top: string)\n${inner.join("\n")}\nend\n`;
  const fromInner = (warnings: readonly string[], text: string) => {
    const first = linesAbove(text, "hp: number");
    const indent = text.split("\n")[first]!.search(/\S/);
    return warnings.map((warning) =>
      warning.replace(/^(\d+):(\d+)-(\d+):(\d+)/, (_, line, from, _to, to) => `${line - 3 - first}:${from - indent}-${to - indent}`),
    );
  };
  const cases: [string, string][] = [
    ["function greet()", inHero("function greet(top: string)", ...indented(...inner), "end")],
    ["greet()", inHero("greet(top: string)", ...indented(...inner), "end")],
    ["greet = function()", inHero("greet = function(top: string)", ...indented(...inner), "end")],
    ["a function with a type", inHero("greet: any = function(top: string)", ...indented(...inner), "end")],
    ["a definition in between", inHero("greet(top: string)", ...indented("define middle {", ...indented("other()", ...indented(...inner), "end"), "}"), "end")],
    [
      "a definition in between, in a function with a type",
      inHero("greet: any = function(top: string)", ...indented("define middle {", ...indented("other()", ...indented(...inner), "end"), "}"), "end"),
    ],
    [
      "a definition in between, in a function under an open type",
      inHero("...: any", "greet = function(top: string)", ...indented("define middle {", ...indented("other()", ...indented(...inner), "end"), "}"), "end"),
    ],
    ["a definition in a function", `function outer()\n${inHero("greet(top: string)", ...indented(...inner), "end")}end\n`],
  ];
  test.each(MODES.flatMap((mode) => cases.map(([name, text]) => [mode, name, text] as const)))("%s, %s", async (mode, _name, text) => {
    const expected = fromInner(await warningsIn(mode, outside), outside);
    expect(expected).toHaveLength(mode === "nocheck" ? 0 : 2);
    expect(fromInner(await warningsIn(mode, text), text)).toEqual(expected);
  });
});

describe("a function whose property has a type is checked once, with that type, in a definition written in a function", () => {
  const middle = ["define middle {", "  f: (any) -> () = function(x)", "    local a: number = x", "    local b: string = x", "    nope()", "  end", "}"];
  test.each([
    ["a definition's function", inHero("greet()", ...middle.map((line) => `  ${line}`), "end")],
    ["a definition's function with a type", inHero("greet: any = function()", ...middle.map((line) => `  ${line}`), "end")],
    ["a definition in a function", `function outer()\n${inHero("greet()", ...middle.map((line) => `  ${line}`), "end")}end\n`],
    ["a function", `function outer()\n${middle.join("\n")}\nend\n`],
  ])("in %s", async (_name, text) => {
    expect(await warningsIn("strict", text)).toEqual([unknown(text, "nope")]);
    expect(await warningsIn("nonstrict", text)).toEqual([unknown(text, "nope")]);
    expect(await warningsIn("nocheck", text)).toEqual([]);
  });
});

describe("a function between two typed properties follows the script's mode, also when it holds a definition with types", () => {
  const middle = [
    "define middle {",
    '  a: number = "a"',
    "  other()",
    '    local own: number = "own"',
    "    define inner {",
    '      hp: number = "hp"',
    "    }",
    "  end",
    '  b: number = "b"',
    "}",
  ];
  const surroundings: [string, string][] = [
    ["a definition's function", inHero("greet()", ...middle.map((line) => `  ${line}`), "end")],
    ["a function", `function outer()\n${middle.join("\n")}\nend\n`],
    ["a scene's function", `scene two\n  & local f = function()\n${middle.map((line) => `    ${line}\n`).join("")}  end\nend\n`],
  ];
  test.each(surroundings)("in %s", async (_name, text) => {
    const wrong = (value: string) => {
      const line = linesAbove(text, `"${value}"`);
      const start = text.split("\n")[line]!.indexOf(`"${value}"`);
      return mismatch(`${line + 3}:${start}-${line + 3}:${start + value.length + 2}`, "number", "string");
    };
    const typed = ["a", "hp", "b"].map(wrong);
    expect((await warningsIn("nonstrict", text)).sort()).toEqual([...typed].sort());
    expect((await warningsIn("strict", text)).sort()).toEqual([...typed, wrong("own")].sort());
    expect(await warningsIn("nocheck", text)).toEqual([]);
  });
});

test("a definition written in a function whose property has a type is checked strictly with that function", async () => {
  const text = inHero("make: any = function(p: number)", '  local near = "n"', ...NESTED, "end");
  const line = linesAbove(text, "local s") + 3;
  const start = text.split("\n")[line - 3]!.indexOf("= p") + 2;
  const warnings = [mismatch(`${line}:${start}-${line}:${start + 1}`, "string", "number"), unknown(text, "nope")];
  expect(await warningsIn("strict", text)).toEqual(warnings);
  expect(await warningsIn("nonstrict", text)).toEqual(warnings);
  expect(await warningsIn("nocheck", text)).toEqual([]);
});

const editable = async (text: string) => {
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  let current = text;
  let version = 1;
  const checks = newTypeChecks();
  const edit = async (find: string, replacement: string) => {
    const from = current.indexOf(find);
    const at = (offset: number) => ({ line: current.slice(0, offset).split("\n").length - 1, character: offset - current.lastIndexOf("\n", offset - 1) - 1 });
    const range = { start: at(from), end: at(from + find.length) };
    compiler.updateDocument({ textDocument: { uri: MAIN_URI, version: ++version }, contentChanges: [{ range, text: replacement }] });
    current = current.slice(0, from) + replacement + current.slice(from + find.length);
    const { program, stats } = await compileTyped(compiler, MAIN_URI, checks);
    const fresh = programCompiler({ [MAIN_URI]: current });
    expect(typesOf(program)).toEqual(typesOf((await compileTyped(fresh.compiler, MAIN_URI)).program));
    return { warnings: typesOf(program), sent: stats!.sentUnits, checked: stats!.checkedUnits };
  };
  await compileTyped(compiler, MAIN_URI, checks);
  return edit;
};

test("an edit checks only the function it changes, and warnings move with their lines", async () => {
  const edit = await editable(
    fileIn("strict", inHero("function first()", "  nope()", "end", "function second()", "  local n = 1", "  return n", "end")),
  );
  const nope = (line: number) => `${line}:4-${line}:8 Unknown global 'nope'; consider assigning to it first`;
  expect(await edit("Hi.", "Hello.")).toEqual({ warnings: [nope(5)], sent: 0, checked: 0 });
  expect(await edit("define hero", "\n\ndefine hero")).toEqual({ warnings: [nope(7)], sent: 0, checked: 0 });
  expect(await edit("return n\n", "return m\n")).toMatchObject({ warnings: [nope(7), "11:11-11:12 Unknown global 'm'; consider assigning to it first"], sent: 1, checked: 1 });
});

test("the warnings of a definition written in a definition's function move with their lines, and follow an edit in it", async () => {
  const edit = await editable(fileIn("strict", inHero("greet()", "  define inner {", '    hp: number = "x"', "  }", "end")));
  const wrong = (line: number) => mismatch(`${line}:19-${line}:22`, "number", "string");
  expect(await edit("Hi.", "Hello.")).toEqual({ warnings: [wrong(6)], sent: 0, checked: 0 });
  expect(await edit("define hero", "\n\ndefine hero")).toEqual({ warnings: [wrong(8)], sent: 0, checked: 0 });
  expect(await edit('"x"', "1")).toMatchObject({ warnings: [] });
  expect(await edit("= 1", '= "y"')).toMatchObject({ warnings: [wrong(8)] });
});
