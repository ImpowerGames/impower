import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, IGNORED_LIST_FIELD_CODE, IGNORED_STATEMENT_CODE, UNKNOWN_PROPERTY_CODE } from "../../src/compiler/types/diagnosticTypes";
import { asScript, guideChapters, guideExamples } from "./guideExamples";

const MAIN = "inmemory:///main.sd";
const TYPE = "scene start\n  A coin.\nend\n\ndefine gadget {\n  ring = 0\n  hover {\n    size = 0\n  }\n}\n\n";
const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
const DOTTED = "Nothing is set here, because a property's name cannot hold a `.`. Write `a { b = … }`.";

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler) => compiler.compile({ textDocument: { uri: MAIN } } as never).program;

const reported = (compiler: SparkdownCompiler) =>
  (programOf(compiler).diagnostics?.[MAIN] ?? []).map(({ message, range, severity, code }) => ({
    text: typeof message === "string" ? message : message.value,
    severity,
    code,
    from: [range.start.line, range.start.character],
    to: [range.end.line, range.end.character],
  })).filter(({ code }) => code !== UNKNOWN_PROPERTY_CODE);

const indented = (lines: string[], by: string) => lines.map((line) => `${by}${line}\n`).join("");

const contextOf = (text: string, kind: string, name: string) => (programOf(configured(text)).context as any)[kind][name];

const STATEMENTS: string[][] = [
  ["a.b = 1"],
  ["a[1] = 1"],
  ["a.b = lib(1)", "  + 2"],
  ["if ring then", "  print(1)", "else", "  print(2)", "end"],
  ["if ring then print(1) end"],
  ["if ring then print(1) else print(2) end"],
  ["do", "  print(1)", "end"],
  ["do", "  do", "    print(1)", "  end", "  local x = { 1 }", "end"],
  ["while ring do", "  print(1)", "end"],
  ["repeat", "  print(1)", "until ring"],
  ["for i = 1, 2 do", "  print(i)", "end"],
  ["return 1"],
  ["return"],
  ["return power, ring"],
  ["type Count = number"],
  ["local first"],
  ["local first, second = 1, 2"],
  ["new ring { size = 1 }"],
  ["new ring = 1"],
  ["@native function spin() return 1 end"],
];

const CONFIG_KINDS = ["style", "animation", "theme", "framing", "morph", "texteffect"];

const HEADERS: [string, string][] = [
  ["a `define`", "define gadget.mine {"],
  ["a `define` of a kind", "define widget {"],
  ["an `override`", "define gadget.mine {\n  power = 1\n}\n\noverride gadget.mine {"],
  ["an `override` of a kind", "override gadget {"],
  ["a `replace`", "define gadget.mine {\n  power = 1\n}\n\nreplace gadget.mine {"],
  ...CONFIG_KINDS.map((kind): [string, string] => [`a \`${kind}\``, `define ${kind}.mine {`]),
  ["an `override` of a `style`", "define style.mine {\n  color = \"red\"\n}\n\noverride style.mine {"],
  ["a `replace` of a `style`", "define style.mine {\n  color = \"red\"\n}\n\nreplace style.mine {"],
];

const atTop = (header: string, lines: string[]) => ({
  before: `${TYPE}${header}\n  first = 5\n`,
  text: `${TYPE}${header}\n  first = 5\n${indented(lines, "  ")}  last = 6\n}\n`,
});

const nested = (header: string, lines: string[]) => ({
  before: `${TYPE}${header}\n  hover {\n    first = 5\n`,
  text: `${TYPE}${header}\n  hover {\n    first = 5\n${indented(lines, "    ")}    last = 6\n  }\n}\n`,
});

const reportsOf = (written: ReturnType<typeof nested>, column: number) => {
  const line = written.before.split("\n").length - 1;
  return reported(configured(written.text)).map(({ from, to, ...rest }) => ({
    ...rest,
    from: [from[0]! - line, from[1]! - column],
    to: [to[0]! - line, to[1]! - column],
  }));
};

describe.each(HEADERS)("a statement in a nested block of %s", (_name, header) => {
  const plain = reportsOf(nested(header, []), 4);

  test.each(STATEMENTS.map((lines) => [lines.join("\n"), lines] as const))(
    "is reported once, as at the top of the body: %s",
    (_text, lines) => {
      const top = reportsOf(atTop(header, lines), 2).filter(({ from }) => from[0]! >= 0 && from[0]! < lines.length);
      const found = reportsOf(nested(header, lines), 4);
      expect(top).toHaveLength(1);
      expect(top[0]).toMatchObject({ text: lines[0]!.startsWith("a.b") ? DOTTED : NOT_A_FIELD, from: [0, 0] });
      expect(found.filter(({ from }) => from[0]! >= 0 && from[0]! < lines.length)).toEqual(top);
      expect(found).toHaveLength(plain.length + 1);
    },
  );
});

describe("the fields beside a statement in a nested block", () => {
  test.each(["gadget", "style", "animation"])("are kept in a `%s`", (kind) => {
    const hover = (lines: string[]) => contextOf(nested(`define ${kind}.mine {`, lines).text, kind, "mine").hover;
    const plain = hover([]);
    expect(Object.keys(plain)).toEqual(expect.arrayContaining(["first", "last"]));
    for (const lines of [...STATEMENTS.filter(([line]) => line !== "return"), ["function spin()", "  return 1", "end"], ["function a.f() return 1 end"]]) {
      expect(hover(lines), lines[0]).toEqual(plain);
    }
  });

  test.each([
    ["a.b = 1, width = 2", [10, 17]],
    ["a.b = 1; width = 2", [10, 17]],
    ["width = 2, a.b = 1", [21, 28]],
    ["return 1; width = 2", [10, 18]],
    ["do lib(1) end, width = 2", [10, 23]],
    ["new ring = 1, width = 2", [10, 22]],
    ["inner { a.b = 1 }, width = 2", [18, 25]],
  ])("are kept on the statement's own line: %s", (body, [from, to]) => {
    for (const kind of ["gadget", "style"]) {
      const text = `${TYPE}define ${kind}.mine {\n  hover { ${body} }\n}\n`;
      const line = TYPE.split("\n").length;
      expect(reported(configured(text)), kind).toMatchObject([{ from: [line, from], to: [line, to] }]);
      expect(String(contextOf(text, kind, "mine").hover.width), kind).toBe("2");
    }
  });
});

test("a function in a nested block is reported at its line", () => {
  const lines = ["function spin()", "  return 1", "end"];
  expect(reportsOf(nested("define gadget.mine {", lines), 4)).toEqual([
    { text: NOT_A_FIELD, severity: DiagnosticSeverity.Warning, code: IGNORED_STATEMENT_CODE, from: [0, 0], to: [0, 15] },
  ]);
  for (const kind of CONFIG_KINDS) {
    const header = `define ${kind}.mine {`;
    const own = (reports: ReturnType<typeof reportsOf>) => reports.filter(({ from }) => from[0] === 0);
    const found = own(reportsOf(nested(header, lines), 4));
    expect(found, kind).toMatchObject([{ text: expect.stringContaining("has no methods") }]);
    expect(found, kind).toEqual(own(reportsOf(atTop(header, lines), 2)));
  }
});

describe("a field or a statement left without its value", () => {
  test.each(["gadget", "style"])("is reported where it stops, and the lines after it are read, in a `%s`", (kind) => {
    const header = `define ${kind}.mine {`;
    const hover = (lines: string[]) => contextOf(nested(header, lines).text, kind, "mine").hover;
    for (const next of ["a.b = 1", "a[1] = 1"]) {
      const found = reportsOf(nested(header, ["color =", next]), 4);
      expect(found.filter(({ from }) => from[0]! >= 0), next).toMatchObject([
        { text: "Expected identifier when parsing expression, got 'a'", from: [0, 6] },
      ]);
      expect(found.filter(({ code }) => code === IGNORED_LIST_FIELD_CODE), next).toEqual([]);
      expect(hover(["color =", next]), next).toMatchObject({ first: expect.anything(), last: expect.anything() });
    }
    expect(reportsOf(nested(header, ["a.b ="]), 4)).toMatchObject([
      { text: "Expected identifier when parsing expression, got 'last'", from: [1, 0], to: [1, 4] },
    ]);
    expect(hover(["a.b ="])).toEqual(hover([]));
  });

  test.each([
    ["part { size = 1 }", "part"],
    ['["part"] { size = 1 }', "part"],
    ["(part) { size = 1 }", "part"],
    ["(part) = 1", "part"],
    ["名 = 1", "名"],
    ["名 { size = 1 }", "名"],
    ["type = 1", "type"],
    ["text-color = 1"],
    ["my-part { size = 1 }"],
    ["[1] = 1"],
  ])("ends a statement before the field on the next line: %s", (field, ...keys) => {
    const header = "define style.mine {";
    const hover = (lines: string[]) => contextOf(nested(header, lines).text, "style", "mine").hover;
    const own = reportsOf(nested(header, [field]), 4).map(({ from, to, ...rest }) => ({
      ...rest,
      from: [from[0]! + 1, from[1]!],
      to: [to[0]! + 1, to[1]!],
    }));
    const [missing, ...others] = reportsOf(nested(header, ["a.b =", field]), 4);
    expect(missing).toMatchObject({ text: expect.stringMatching(/^Expected identifier when parsing expression, got /), from: [1, 0] });
    expect(others).toEqual(own);
    expect(hover(["a.b =", field])).toEqual(hover([field]));
    expect(Object.keys(hover([field])).sort()).toEqual(["first", "last", ...keys].sort());
  });
});

describe("a value in a nested block stays a value", () => {
  const listOf = (kind: string, lines: string[]) =>
    contextOf(`${TYPE}define ${kind}.mine {\n  hover {\n${indented(lines, "    ")}  }\n}\n`, kind, "mine").hover;

  test("text, a table and a choice between two values are list items", () => {
    expect(listOf("gadget", ['"text"', "{ a = 1 }"])).toEqual(["text", { a: 1 }]);
    const values = [
      "if true then 1 else 2",
      'if true then "the end" else "x"',
      "if true then 1 else 2 -- the end",
      "if true then 1 else 2 -- or else",
      "if true then 1 --[[ the end ]] else 2",
      "if true then 1 else --[[ the end ]] 2",
      'if true then [[end]] else "x"',
      'if true then [=[ end ]] ]=] else "x"',
      "if true then { a = 1 } else { b = { c = 2 } }",
      "if true then 1 else (function() return 1 end)()",
      "if true then (function() return 1 end)() else 2",
    ];
    for (const value of values) {
      expect(reported(configured(`${TYPE}define gadget.mine {\n  hover {\n    ${value}\n  }\n}\n`)), value).toEqual([]);
    }
    expect(listOf("style", ["{ a = 1 }", "{ a = 2 }"])).toEqual([{ a: "1" }, { a: "2" }]);
  });

  test("a call is a list item in an ordinary `define`", () => {
    const text = `function lib(x: number): number\n  return x\nend\n\n${TYPE}define gadget.mine {\n  hover {\n    lib(1)\n    lib(2)\n  }\n}\n`;
    expect(reported(configured(text))).toEqual([]);
  });

  test("a `local` with one name sets that name", () => {
    expect(listOf("gadget", ["local a = 1"])).toEqual({ size: 0, a: 1 });
    expect(listOf("style", ["local a = 1"])).toEqual({ a: "1" });
  });

  test("a list keeps its items beside a statement, and its warning on a named field", () => {
    expect(listOf("style", ["{ a = 1 }", "a.b = 1"])).toEqual([{ a: "1" }]);
    const found = reportsOf(nested("define style.mine {", ["{ a = 1 }", "a.b = 1"]), 4);
    expect(found.map(({ code, from }) => [code, from[0]])).toEqual(
      expect.arrayContaining([[IGNORED_LIST_FIELD_CODE, -1], [IGNORED_STATEMENT_CODE, 1], [IGNORED_LIST_FIELD_CODE, 2]]),
    );
    expect(found).toHaveLength(3);
  });
});

test.each(CONFIG_KINDS)("a call in a nested block of a `%s` gets the report it gets at the top of the body", (kind) => {
  const header = `define ${kind}.mine {`;
  for (const call of ["play()", "a.play(1)", "a:play()", "new ring()"]) {
    const top = reportsOf(atTop(header, [call]), 2).filter(({ from }) => from[0] === 0);
    expect(top, call).toMatchObject([{ text: call === "a:play()" ? "Expected '=' when parsing field, got ':'" : NOT_A_FIELD }]);
    expect(reportsOf(nested(header, [call]), 4).filter(({ from }) => from[0] === 0), call).toEqual(top);
  }
});

test("a field without its `=` and a statement beside it are each reported once", () => {
  const lines = ["color: red", "a.b = 1", 'font "Arial"', "opacity", "  = 1", "return 1", "depth 2; a.b = 1; blend fade"];
  const found = reportsOf(nested("define style.mine {", lines), 4).map(({ text, from }) => [from[0], text.split(".")[0]]);
  expect(found.sort(([a], [b]) => Number(a) - Number(b))).toEqual([
    [0, "Expected '=' when parsing field, got ':'"],
    [1, "Nothing is set here, because a property's name cannot hold a `"],
    [2, "Nothing is set here, because the `=` after `font` is missing"],
    [3, "Nothing is set here, because the `=` is on a later line"],
    [5, NOT_A_FIELD.split(".")[0]],
    [6, "Nothing is set here, because the `=` after `depth` is missing"],
    [6, "Nothing is set here, because a property's name cannot hold a `"],
    [6, "Nothing is set here, because the `=` after `blend` is missing"],
  ]);
  const plain = reportsOf(nested("define gadget.mine {", ["size", "  = 1", "a.b = 1"]), 4).map(({ from }) => from[0]);
  expect(plain).toEqual([0, 2]);
});

test.each(["define style.other", "layout other", "screen other", "component other"])(
  "a definition in a nested block gets the report it gets at the top of the body: %s",
  (opening) => {
    for (const kind of CONFIG_KINDS) {
      const header = `define ${kind}.mine {`;
      const lines = [`${opening} {`, "}"];
      const top = reportsOf(atTop(header, lines), 2).filter(({ from }) => from[0] === 0);
      expect(top, kind).toMatchObject([{ text: NOT_A_FIELD }]);
      expect(reportsOf(nested(header, lines), 4).filter(({ from }) => from[0]! >= 0), kind).toEqual(top);
    }
  },
);

test("editing a statement in a nested block reports what a cold compile does", { timeout: 300000 }, () => {
  const written = (line: string) =>
    `${TYPE}define gadget.mine {\n  hover {\n    first = 5\n    ${line}\n  }\n}\n\ndefine style.mine {\n  hover {\n    first = 5\n    ${line}\n  }\n}\n`;
  const at = TYPE.split("\n").length + 2;
  const compiler = configured(written(""));
  let held = "";
  let version = 1;
  const steps = ["a.b = 1", "a.b =", "a.b", "", "return 1", "do print(1) end", "do", "", "repeat print(1) until ring", "new ring = 1", "if ring then 1 else 2", "if ring then print(1) else print(2) end", ""];
  for (const line of steps) {
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: ++version },
      contentChanges: [at + 7, at].map((row) => ({
        range: { start: { line: row, character: 4 }, end: { line: row, character: 4 + held.length } },
        text: line,
      })),
    } as never);
    held = line;
    expect(reported(compiler), line).toEqual(reported(configured(written(line))));
  }
  expect(reported(compiler)).toEqual([]);
});

test("the guide's examples raise no such warning", { timeout: 600000 }, () => {
  const examples = guideChapters().flatMap(guideExamples);
  expect(examples.length).toBeGreaterThan(50);
  const found = examples.flatMap(({ chapter, line, code }) =>
    reported(configured(asScript(code)))
      .filter((report) => report.code === IGNORED_STATEMENT_CODE || report.text === NOT_A_FIELD)
      .map(({ from }) => `${chapter}:${line + from[0]!}`),
  );
  expect(found).toEqual([]);
});
