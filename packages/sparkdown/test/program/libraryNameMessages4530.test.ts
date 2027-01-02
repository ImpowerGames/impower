import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, placeOf, programCompiler, programSession } from "./programHarness";
import { coded, reportText } from "../reportText";
import { duplicateIdentifierMessage } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/DuplicateIdentifier";

const START = "scene start\n  Hi.\nend\n";
const OTHER = "inmemory:///other.sd";

type Reported = [place: string, message: string];

const reportedIn = (program: SparkProgram, uri = MAIN_URI): Reported[] =>
  (program.diagnostics?.[uri] ?? [])
    .filter(({ severity }) => severity === 1 || severity === 2)
    .map(({ code, data, range: { start, end }, message }): Reported => [
      `${start.line}:${start.character}-${end.line}:${end.character}`,
      reportText({ code, message, data }),
    ])
    .sort(([a, m], [b, n]) => a.localeCompare(b, undefined, { numeric: true }) || m.localeCompare(n));

const reported = (text: string) => reportedIn(programCompiler({ [MAIN_URI]: text }).compile().program);

const codesOf = (text: string) =>
  Object.values(programCompiler({ [MAIN_URI]: text }).compile().program.diagnostics ?? {})
    .flat()
    .map(({ code }) => code);

const libraryFunction = (name: string, kind: string) =>
  `\`${name}\` cannot be used for the name of a ${kind} because it's a built in function`;
const builtinGlobal = (name: string) =>
  coded("builtin-global-name", { name });
const builtinDefine = (name: string) =>
  `Duplicate identifier \`${name}\`. A builtin define named \`${name}\` already exists`;
const overwritten = (name: string) =>
  `Built-in global '${name}' is overwritten here; consider using a local or changing the name`;
const unused = (name: string) => `Function '${name}' is never used; prefix with '_' to silence`;
const duplicate = (name: string, kind: string, line: number) =>
  duplicateIdentifierMessage(name, kind, `line ${line} of 'main'`);

const TOP: Record<string, (name: string) => string> = {
  store: (name) => `store ${name} = 1\n`,
  const: (name) => `const ${name} = 1\n`,
  function: (name) => `function ${name}()\n  return 1\nend\n`,
  define: (name) => `define ${name} {\n  a = 1\n}\n`,
};
const INNER: Record<string, (name: string) => string> = {
  label: (name) => `scene host\n  Hi.\n  label ${name}\n  L.\nend\n`,
  choice: (name) => `scene host\n  choose\n    * label ${name}\n      [Pick]\n      P.\n  end\nend\n`,
};
const REFUSED = { ...TOP, ...INNER };
const KINDS = Object.keys(REFUSED);

const nameIn = (text: string, name: string, from = 0): string => {
  const before = text.slice(0, text.search(new RegExp(`\\b${name}\\b`))).split("\n");
  return placeOf(from + before.length - 1, before.at(-1)!.length, name);
};
const lineCount = (text: string) => text.split("\n").length - 1;

describe("a declaration named like a library function is one error in the author's word (#4530)", () => {
  test.each(["print", "next"].flatMap((name) => KINDS.map((kind) => [kind, name] as const)))("%s %s", (kind, name) => {
    const text = REFUSED[kind]!(name);
    expect(reported(text + START)).toEqual([[nameIn(text, name), libraryFunction(name, kind)]]);
  });

  test("a store in a list of names", () => {
    expect(reported(`store a, print = 1, 2\n${START}`)).toEqual([[placeOf(0, 9, "print"), libraryFunction("print", "store")]]);
  });

  test("a function that something calls", () => {
    const text = TOP["function"]!("print");
    expect(reported(`${text}scene start\n  & print()\n  Hi.\nend\n`)).toEqual([
      [nameIn(text, "print"), libraryFunction("print", "function")],
    ]);
  });

  test("beside a line that cannot be read", () => {
    const text = "store print = 1\nscene start\n  & x = = 2\n  Hi.\nend\n";
    expect(reported(text).filter(([place]) => place.startsWith("0:"))).toEqual([
      [placeOf(0, 6, "print"), libraryFunction("print", "store")],
    ]);
  });

  test("a .sdm file that is compiled on its own", () => {
    const uri = "inmemory:///helpers.sdm";
    const { program } = programCompiler({ [uri]: "function print() end\nfunction print() end\nconst next = 1\n" }).compile(uri);
    expect(reportedIn(program, uri)).toEqual([
      [placeOf(0, 9, "print"), libraryFunction("print", "function")],
      [placeOf(1, 9, "print"), libraryFunction("print", "function")],
      [placeOf(2, 6, "next"), libraryFunction("next", "const")],
    ]);
  });
});

describe("two declarations of a library function's name are one error each (#4530)", () => {
  const pairs = KINDS.flatMap((first) => KINDS.map((second) => [first, second] as const));

  test.each(pairs)("%s then %s", (first, second) => {
    const a = REFUSED[first]!("print");
    const b = REFUSED[second]!("print").replace("host", "guest");
    expect(reported(a + b + START)).toEqual([
      [nameIn(a, "print"), libraryFunction("print", first)],
      [nameIn(b, "print", lineCount(a)), libraryFunction("print", second)],
    ]);
  });

  test.each(pairs)("%s, and %s in another file", (first, second) => {
    const a = REFUSED[first]!("print");
    const b = REFUSED[second]!("print").replace("host", "guest");
    const { program } = programCompiler({ [MAIN_URI]: a + START, [OTHER]: b }).compile();
    expect(reportedIn(program)).toEqual([[nameIn(a, "print"), libraryFunction("print", first)]]);
    expect(reportedIn(program, OTHER)).toEqual([[nameIn(b, "print"), libraryFunction("print", second)]]);
  });

  test.each([
    ["label", "  label print\n  L.\n"],
    ["choice", "  choose\n    * label print\n      [Pick]\n      P.\n  end\n"],
  ])("two of kind %s in one scene", (kind, point) => {
    expect(reported(`scene host\n${point}${point}end\n${START}`)).toEqual([
      [nameIn(point, "print", 1), libraryFunction("print", kind)],
      [nameIn(point, "print", 1 + lineCount(point)), libraryFunction("print", kind)],
    ]);
  });

  test.each(Object.keys(TOP))("a scene, which may have the name, beside a %s", (kind) => {
    const text = TOP[kind]!("print");
    const expected = (from: number) => [[nameIn(text, "print", from), libraryFunction("print", kind)]];
    expect(reported(`${text}scene print\n  A.\nend\n${START}`)).toEqual(expected(0));
    expect(reported(`scene print\n  A.\nend\n${text}${START}`)).toEqual(expected(3));
  });
});

describe("a name of a builtin global is one message on each declaration (#4530)", () => {
  const MESSAGES: Record<string, (name: string) => string> = {
    store: builtinDefine,
    const: builtinDefine,
    function: builtinGlobal,
    scene: builtinGlobal,
  };
  const declare: Record<string, (name: string) => string> = { ...TOP, scene: (name) => `scene ${name}\n  A.\nend\n` };
  const kinds = Object.keys(MESSAGES);

  test.each(["game", "color"].flatMap((name) => kinds.flatMap((a) => kinds.map((b) => [name, a, b] as const)))
    .filter(([, a, b]) => !(a === "const" && b === "const")))(
    "%s: %s then %s",
    (name, first, second) => {
      const a = declare[first]!(name);
      const b = declare[second]!(name);
      expect(reported(a + b + START)).toEqual([
        [nameIn(a, name), MESSAGES[first]!(name)],
        [nameIn(b, name, lineCount(a)), MESSAGES[second]!(name)],
      ]);
    },
  );

  test.each(["scene", "function"])("a %s after a define, which is a redefinition", (kind) => {
    const a = TOP["define"]!("game");
    const b = declare[kind]!("game");
    expect(codesOf(a + b + START)).toContain("redefined-builtin");
    expect(reported(a + b + START).filter(([place]) => place !== nameIn(a, "game"))).toEqual([
      [nameIn(b, "game", 3), builtinGlobal("game")],
    ]);
  });
});

describe("a library name that is not refused (#4530)", () => {
  const inScene = (...body: string[]) => `scene start\n${body.map((line) => `  ${line}\n`).join("")}end\n`;

  test.each(["& print = 1", "& print = function() end", "& print += 1"])("%s keeps its warning", (write) => {
    expect(reported(inScene(write, "Hi."))).toEqual([[placeOf(1, 4, "print"), overwritten("print")]]);
  });

  test("a table of the library keeps its warnings", () => {
    expect(reported(`store math = 1\n${START}`)).toEqual([[placeOf(0, 6, "math"), overwritten("math")]]);
    expect(reported(`function count()\nend\n${START}`)).toEqual([
      [placeOf(0, 9, "count"), overwritten("count")],
      [placeOf(0, 9, "count"), unused("count")],
    ]);
  });

  test("a function inside a function keeps its warning", () => {
    expect(reported(`function outer()\n  function print() end\n  print()\nend\n${inScene("& outer()", "Hi.")}`)).toEqual([
      [placeOf(1, 11, "print"), overwritten("print")],
    ]);
  });

  test("a function in a layout's handler keeps its warnings", () => {
    expect(reported(`layout menu {\n  button "a" @click={ function print() end }\n}\n${START}`)).toEqual([
      [placeOf(1, 31, "print"), overwritten("print")],
      [placeOf(1, 31, "print"), unused("print")],
    ]);
  });

  test("a function of a .sdm file that a script runs keeps its warning", () => {
    const uri = "inmemory:///tools.sdm";
    const { program } = programCompiler({
      [MAIN_URI]: `run "tools.sdm"\n${START}`,
      [uri]: "function print() end\nprint()\nconst function next() end\nnext()\n",
    }).compile();
    expect(reportedIn(program)).toEqual([]);
    expect(reportedIn(program, uri)).toEqual([
      [placeOf(0, 9, "print"), overwritten("print")],
      [placeOf(2, 15, "next"), overwritten("next")],
    ]);
  });

  test("a local, a parameter, a scene and a branch take the name", () => {
    const scene = "scene next(assert)\n  Got {assert}.\n  -> type\n  branch type\n    B.\n  end\nend\n";
    expect(reported(inScene("local print = 1", "Got {print}.", "-> next(1)") + scene)).toEqual([]);
  });

  test("two plain names keep their duplicate, beside a function nothing uses", () => {
    expect(reported(`store mine = 1\nstore mine = 2\n${START}`)).toEqual([
      [placeOf(1, 6, "mine"), duplicate("mine", "store", 1)],
    ]);
    expect(reported(`scene mine\n  A.\nend\nfunction mine()\n  return 1\nend\n${START}`)).toEqual([
      [placeOf(3, 9, "mine"), duplicate("mine", "scene", 1)],
      [placeOf(3, 9, "mine"), unused("mine")],
    ]);
  });
});

test("the messages after an edit are a cold compile's (#4530)", () => {
  const session = programSession("store mine = 1\nfunction other()\n  return 1\nend\nscene start\n  Hi.\n  label place\n  L.\nend\n");
  const steps: [string, string][] = [
    ["store mine", "store print"],
    ["function other", "function print"],
    ["label place", "label print"],
    ["store print", "store game"],
    ["function print", "function game"],
    ["function game", "scene game"],
    ["store game = 1", "override game {\n  declare a = 1\n}"],
    ["scene game", "function next"],
    ["override game {\n  declare a = 1\n}", "store next = 1"],
    ["function next", "function other"],
    ["store next", "const next"],
    ["label print", "label place"],
    ["const next", "store other"],
    ["function other", "function print"],
    ["store other", "store mine"],
    ["function print", "function other"],
  ];
  for (const [before, after] of steps) {
    session.edit(before, after);
    expect(reportedIn(session.program), `${before} to ${after}`).toEqual(reported(session.text));
  }
});
