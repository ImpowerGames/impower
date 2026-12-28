import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { UNKNOWN_PROPERTY_CODE } from "../../src/compiler/types/diagnosticTypes";
import { recordedScript } from "../program/programHarness";
import { expectIncrementalEqualsCold } from "./defineReadings";
import { reportText } from "../reportText";

vi.setConfig({ testTimeout: 240_000 });

const MAIN = "inmemory:///main.sd";
const TYPES = "scene start\n  A coin.\nend\n\ndefine ring {\n  size = 0\n}\n\ndefine gadget {\n  ring = 0\n  power = 0\n  color = 0\n}\n\n";
const FIRST_LINE = TYPES.split("\n").length - 1;
const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
const STRAY_END = "Expected <eof>, got 'end'";
const DOTTED = "Nothing is set here, because a property's name cannot hold a `.`. Write `a { b = … }`.";
const MISSING_BRACE = /This define is missing its closing `}`/;
const CONFIG_KINDS = ["style", "animation", "theme", "framing", "morph", "texteffect"];

interface Reading {
  fields: { ring?: unknown; power?: unknown; color?: unknown; hover?: unknown };
  reports: string[];
  hasProgram: boolean;
}

function read(text: string, kind = "gadget"): Reading {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: `${TYPES}${text}`, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN } } as never);
  const { $type, $name, ...fields } = (program.context as any)?.[kind]?.["mine"] ?? {};
  const reports = (program.diagnostics?.[MAIN] ?? [])
    .filter(({ code }) => code !== UNKNOWN_PROPERTY_CODE)
    .map(({ code, data, message, range, severity }) => {
      const text = reportText({ code, message, data });
      return `${severity === 1 ? "error" : "warning"} ${range.start.line - FIRST_LINE}:${range.start.character}-${range.end.character} ${text}`;
    });
  return { fields, reports, hasProgram: !!program.chunks };
}

const define = (lines: string[], kind = "gadget") => `define ${kind}.mine {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

const nested = (lines: string[], kind = "gadget") => define(["hover {", ...lines.map((line) => `  ${line}`), "}", "power = 3"], kind);

const atMargin = (text: string) => text.replace(/^ +/gm, (indent) => (indent.length > 2 ? indent.slice(2) : indent));

describe("a stray `end` in a definition whose braces are complete (I-4081)", () => {
  test("a method shorthand in a nested block is reported once and the fields beside it are kept", () => {
    const { fields, reports } = read(nested(['color = "red"', "f()", "  print(1)", "end", "size = 2"]));
    expect(fields).toEqual({ ring: 0, power: 3, color: 0, hover: { color: "red", size: 2 } });
    expect(reports).toEqual([`warning 3:4-7 ${NOT_A_FIELD}`]);
  });

  test("a method shorthand with parameters, blocks and a table is one report", () => {
    const { fields, reports } = read(
      nested(["f(a, b)", "  self.x = { 1, 2 }", "  y = 2", "  if a then", "    return b", "  end", "end", "size = 2"]),
    );
    expect(fields.hover).toEqual({ size: 2 });
    expect(reports).toEqual([`warning 2:4-11 ${NOT_A_FIELD}`]);
  });

  test("a method shorthand on one line is one report, and a stray `end` after a call is another", () => {
    const { fields, reports } = read(nested(["f() print(1); return 1 end", "size = 2"]));
    expect(fields.hover).toEqual({ size: 2 });
    expect(reports).toEqual([`warning 2:4-30 ${NOT_A_FIELD}`]);
    expect(read(nested(["math.abs(1) end", "2"])).reports).toEqual([`error 2:16-19 ${STRAY_END}`]);
  });

  test("calls in one column above an `end` are values, and the `end` is stray", () => {
    const { reports } = read(`function lib(x: number): number\n  return x\nend\n\n${nested(["lib(1)", "lib(2)", "end"])}`);
    expect(reports).toEqual([`error 8:4-7 ${STRAY_END}`]);
  });

  test("a call in a list is still a value, whatever its neighbours", () => {
    const { reports } = read(`function lib(x: number): number\n  return x\nend\n\n${nested(["lib(1)", "lib(2)", "{ size = 1 }"])}`);
    expect(reports).toEqual([]);
  });

  test.each(CONFIG_KINDS)("a method shorthand in a nested block of a %s is reported as a method", (kind) => {
    const { reports } = read(define(["hover {", '  color = "red"', "  f()", "    print(1)", "  end", '  opacity = "2"', "}"], kind), kind);
    const own = reports.filter((report) => / 3:/.test(report));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/3:4-5 .* has no methods, so `f` cannot be declared in it\.$/);
    expect(reports.some((report) => MISSING_BRACE.test(report) || report.includes(STRAY_END))).toBe(false);
  });

  test.each<[string, string, Record<string, unknown>, string]>([
    ["after a value in a nested block", nested(["color = 1 end", "size = 2"]), { hover: { color: 1, size: 2 }, power: 3 }, "2:14-17"],
    ["after a value at the top", define(["color = 1 end", "power = 3"]), { color: 1, power: 3 }, "1:12-15"],
    ["on its own line in a nested block", nested(["color = 1", "end", "size = 2"]), { hover: { color: 1, size: 2 }, power: 3 }, "3:4-7"],
    ["on its own line at the top", define(["color = 1", "end", "power = 3"]), { color: 1, power: 3 }, "2:2-5"],
    ["first in a nested block", nested(["end", "size = 2"]), { hover: { size: 2 }, power: 3 }, "2:4-7"],
    ["two blocks deep", define(["hover {", "  inner {", "    size = 1", "    end", "    edge = 2", "  }", "}", "power = 3"]), { hover: { inner: { size: 1, edge: 2 } }, power: 3 }, "4:6-9"],
    ["in a block on the definition's line", "define gadget.mine { hover { size = 1 end }, power = 3 }\n", { hover: { size: 1 }, power: 3 }, "0:38-41"],
  ])("%s is one report on the `end`", (_name, text, kept, at) => {
    const { fields, reports } = read(text);
    expect(fields).toEqual({ ring: 0, power: 0, color: 0, ...kept });
    expect(reports).toEqual([`error ${at} ${STRAY_END}`]);
    expectIncrementalEqualsCold(`${text}scene start\nend\n`);
  });

  test("after an `if` value the value and the fields below are kept", () => {
    const value = "if true then 1 else 2";
    const top = read(define([`power = ${value} end`, "ring = 2"]));
    expect(top.fields.ring).toBe(2);
    expect(top.reports.filter((report) => !report.includes("Initial value"))).toEqual([
      `error 1:32-35 ${STRAY_END}`,
    ]);
    expect(read(nested([`color = ${value} end`, "size = 2"])).reports).toEqual([`error 2:34-37 ${STRAY_END}`]);
  });

  test.each(CONFIG_KINDS)("a %s keeps the lines beside a stray `end` in its body and in a block", (kind) => {
    const lines = ["hover {", "  color = 1", "  end", "  size = 2", "}", "end", "power = 3"];
    const without = read(define(lines.map((line) => (line.trim() === "end" ? "" : line)), kind), kind);
    const { fields, reports } = read(define(lines, kind), kind);
    expect(fields).toEqual(without.fields);
    expect(reports.filter((report) => !without.reports.includes(report))).toEqual([`error 3:4-7 ${STRAY_END}`, `error 6:2-5 ${STRAY_END}`]);
  });

  test.each(["else", "elseif", "until"])("a stray `%s` in a nested block is one report too", (closer) => {
    const { fields, reports } = read(nested(["color = 1", closer, "size = 2"]));
    expect(fields).toMatchObject({ hover: { color: 1, size: 2 }, power: 3 });
    expect(reports).toEqual([`error 3:4-${4 + closer.length} Expected <eof>, got '${closer}'`]);
  });

  test.each([
    "define gadget.mine { size = 1 end }",
    "define gadget.mine { hover { size = 1 end } }",
    "define gadget.mine { hover { size = 1 } end }",
  ])("on the line of the definition's `{` it is stray when a `}` follows it: %s", (line) => {
    const from = line.indexOf(" end") + 1;
    expect(read(`${line}\n`).reports).toEqual([`error 0:${from}-${from + 3} ${STRAY_END}`]);
  });

  test.each([["until", " true"], ["elseif", " a then"], ["else", " print(1)"]])("a stray `%s` with `%s` after it is one report", (closer, rest) => {
    const report = (line: number, column: number) => `error ${line}:${column}-${column + closer.length} Expected <eof>, got '${closer}'`;
    const top = read(define(["color = 1", `${closer}${rest}`, "power = 3"]));
    expect(top.fields).toEqual({ ring: 0, power: 3, color: 1 });
    expect(top.reports).toEqual([report(2, 2)]);
    const block = read(nested(["color = 1", `${closer}${rest}`, "size = 2"]));
    expect(block.fields.hover).toEqual({ color: 1, size: 2 });
    expect(block.reports).toEqual([report(3, 4)]);
  });

  test("two stray closers on one line are two reports", () => {
    expect(read(define(["color = 1 end end", "power = 3"])).reports).toEqual([`error 1:12-15 ${STRAY_END}`, `error 1:16-19 ${STRAY_END}`]);
  });

  test("a block keyed `replace` or `override` is no definition's line", () => {
    for (const key of ["replace", "override"]) {
      const { fields, reports } = read(define([`${key} { size = 1 end`, "  edge = 2", "}", "ring = 2"]));
      expect(fields).toEqual({ ring: 2, power: 0, color: 0, [key]: { size: 1, edge: 2 } });
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatch(/got 'end'$/);
    }
  });

  test("a stray `end` after a `store` is one report", () => {
    expect(read("store z = if true then 1 else 2 end\n").reports).toEqual([`error 0:32-35 ${STRAY_END}`]);
  });
});

describe("a definition whose closing `}` is missing", () => {
  const STORY = "\nstore coins = 5\n\nscene shop\n  You hold {coins}.\nend\n";

  test.each<[string, string]>([
    ["an `end` in the place of the `}`", "define gadget.mine {\n  power = 1\nend\n"],
    ["an `end` in the place of both", "define gadget.mine {\n  power = 1\n  hover {\n    size = 1\nend\n"],
    ["nothing in its place", "define gadget.mine {\n  power = 1\n"],
  ])("%s is still reported, and the scene after it is read", (_name, text) => {
    const { fields, reports, hasProgram } = read(`${text}${STORY}`);
    expect(fields.power).toBe(1);
    expect(reports.filter((report) => /^error 0:0-20 This define is missing its closing `}`/.test(report))).toHaveLength(1);
    expect(hasProgram).toBe(true);
    expect(reports.some((report) => report.endsWith("top-level-statement"))).toBe(false);
  });

  test("an `end` in the place of the `}` leaves the lines after it alone", () => {
    const { fields } = read(`define gadget.mine {\n  power = 1\nend\n${STORY}`);
    expect(fields).toEqual({ ring: 0, power: 1, color: 0 });
  });

  test.each(["{ end", "{ size = 1 end", "{ hover { end", "{ hover { size = 1 end", "{ hover { size = 1 } end", "{ end -- }", '{ size = "}" end --[[ } ]]'])("an `end` on the line of the `{` belongs to the block around it: %s", (body) => {
    for (const kind of ["gadget", "style"]) {
      const { reports } = read(`scene two\n  if true then\n    define ${kind}.mine ${body}\n  Hi.\nend\n`, kind);
      expect(reports.filter((report) => /This define is missing/.test(report))).toHaveLength(1);
      expect(reports.some((report) => /closing `end`|got 'end'/.test(report))).toBe(false);
    }
  });

  test("a definition indented in a scene leaves the scene its `end`", () => {
    const { reports } = read("scene two\n  define gadget.mine {\n    power = 1\nend\n\nscene three\n  Hi.\nend\n");
    expect(reports.filter((report) => MISSING_BRACE.test(report))).toHaveLength(1);
    expect(reports.some((report) => report.includes(STRAY_END))).toBe(false);
  });
});

describe("a bare `return` in a definition (I-4083)", () => {
  test.each<[string, string[]]>([
    ["alone", ["return"]],
    ["before a line comment", ["return -- why"]],
    ["before a block comment that spans lines", ["return --[[ a", "b ]]"]],
  ])("%s keeps the next field", (_name, lines) => {
    const top = read(define(["power = 5", ...lines, "ring = 2"]));
    expect(top.fields).toEqual({ ring: 2, power: 5, color: 0 });
    expect(top.reports).toHaveLength(1);
    expect(top.reports[0]).toMatch(/^warning 2:2-/);
    const block = read(nested(["edge = 5", ...lines, "size = 2"]));
    expect(block.fields.hover).toEqual({ edge: 5, size: 2 });
    expect(block.reports).toHaveLength(1);
    expect(block.reports[0]).toMatch(/^warning 3:4-/);
  });

  test("the report covers the `return` alone", () => {
    expect(read(define(["power = 5", "return", "ring = 2"])).reports).toEqual([`warning 2:2-8 ${NOT_A_FIELD}`]);
  });

  test("a method, a block and a bracket key after it are kept", () => {
    const { fields, reports } = read(define(["return", "hover {", "  size = 1", "}", "return", '["ring"] = 2', "return", "f()", "  print(1)", "end", "power = 3"]));
    expect(fields).toEqual({ ring: 2, power: 3, color: 0, hover: { size: 1 } });
    expect(reports).toEqual([1, 5, 7].map((line) => `warning ${line}:2-8 ${NOT_A_FIELD}`));
  });

  test.each(CONFIG_KINDS)("a %s keeps the field after it", (kind) => {
    const lines = ["hover {", "  color = 1", "  return", "  size = 2", "}", "return", "power = 3"];
    const without = read(define(lines.map((line) => (line.trim() === "return" ? "" : line)), kind), kind);
    const { fields, reports } = read(define(lines, kind), kind);
    expect(fields).toEqual(without.fields);
    expect(reports.filter((report) => !without.reports.includes(report))).toEqual([`error 3:4-10 ${NOT_A_FIELD}`, `error 6:2-8 ${NOT_A_FIELD}`]);
  });
});

describe("a field after a mistaken statement on its line (I-4084)", () => {
  test.each<[string, string]>([
    ["a.b = 1", DOTTED],
    ["a[1] = 1", NOT_A_FIELD],
    ["print(1)", NOT_A_FIELD],
    ["print(math.abs(2))", NOT_A_FIELD],
    ['print(":)")', NOT_A_FIELD],
    ["print('(', `)`, [[)]], --[[ ( ]] 1)", NOT_A_FIELD],
    ["print(a(b(c(d(e(1))))))", NOT_A_FIELD],
    ["return", NOT_A_FIELD],
    ["return 1", NOT_A_FIELD],
    ["do print(1) end", NOT_A_FIELD],
    ["math.abs(1)", NOT_A_FIELD],
  ])("`%s; ring = 2` sets `ring` and reports the statement alone", (statement, message) => {
    for (const rest of ["; ring = 2", ";ring = 2", "; ring = 2; power = 4", "; ; ring = 2"]) {
      const { fields, reports } = read(define([`${statement}${rest}`]));
      expect(fields.ring, rest).toBe(2);
      expect(reports, rest).toEqual([`warning 1:2-${2 + statement.length} ${message}`]);
    }
  });

  test("text with no `;` after it is reported to the end of its line", () => {
    const { fields, reports } = read(define(["a.b = 1 ring = 2", "power = 3"]));
    expect(fields).toEqual({ ring: 0, power: 3, color: 0 });
    expect(reports).toEqual([`warning 1:2-18 ${DOTTED}`]);
  });

  test.each(CONFIG_KINDS)("a line a %s cannot read adds nothing of the line", (kind) => {
    const { fields, reports } = read(define(["& >> hover { size = 1 }", "power = 3"], kind), kind);
    expect(fields).toEqual(read(define(["power = 3"], kind), kind).fields);
    expect(reports.filter((report) => / 1:/.test(report))).toEqual([`error 1:2-25 ${NOT_A_FIELD}`]);
  });

  test("two statements and a field on one line", () => {
    const { fields, reports } = read(define(["a.b = 1; math.abs(1); ring = 2"]));
    expect(fields.ring).toBe(2);
    expect(reports).toEqual([`warning 1:2-22 ${DOTTED}`]);
  });

  test("a function and an open mark after it are kept", () => {
    const { fields, reports } = read(define(["a.b = 1; function spin() return 1 end", "a.b = 1; ...", "ring = 2"]));
    expect(fields.ring).toBe(2);
    expect(reports).toEqual([1, 2].map((line) => `warning ${line}:2-9 ${DOTTED}`));
  });

  test("a definition written on one line", () => {
    const { fields, reports } = read("define gadget.mine { print(1); ring = 2 }\n");
    expect(fields.ring).toBe(2);
    expect(reports).toEqual([`warning 0:21-29 ${NOT_A_FIELD}`]);
  });

  test("a method keeps a `;` of its own", () => {
    const { fields, reports } = read(define(["f() print(1); print(2) end", "g()", "  print(1); print(2)", "end", "ring = 2"]));
    expect(fields).toEqual({ ring: 2, power: 0, color: 0 });
    expect(reports).toEqual([]);
  });

  test.each(CONFIG_KINDS)("a %s keeps the field", (kind) => {
    for (const statement of ["a.b = 1", "print(1)", "return 1"]) {
      const { fields } = read(define([`${statement}; power = 4`], kind), kind);
      expect(fields, statement).toEqual(read(define(["power = 4"], kind), kind).fields);
    }
  });
});

describe("a compound operator after a key in a definition (I-3941)", () => {
  const only = (key: string) => `Nothing is set here, because only \`=\` sets a property. Write \`${key} = …\`.`;
  const KEYS = ["color", '["color"]', "(color)"];
  const OPERATORS = ["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="];

  test.each(KEYS.flatMap((key) => OPERATORS.map((operator) => [key, operator] as const)))("`%s %s` is reported at the operator and stores nothing", (key, operator) => {
    const at = (line: number, column: number) => `error ${line}:${column}-${column + operator.length} ${only(key)}`;
    const top = read(define(["power = 1", `${key} ${operator} 1`, "ring = 2"]));
    expect(top.fields).toEqual({ ring: 2, power: 1, color: 0 });
    expect(top.reports).toEqual([at(2, 3 + key.length)]);
    const block = read(nested(["edge = 1", `${key} ${operator} 1`, "size = 2"]));
    expect(block.fields.hover).toEqual({ edge: 1, size: 2 });
    expect(block.reports).toEqual([at(3, 5 + key.length)]);
  });

  test("a value over several lines goes with it", () => {
    const { fields, reports } = read(define(["color += {", "  a = 1", "}", "ring = 2"]));
    expect(fields).toEqual({ ring: 2, power: 0, color: 0 });
    expect(reports).toEqual([`error 1:8-10 ${only("color")}`]);
  });

  test("a field after it on its line is kept", () => {
    expect(read(define(["color += 1; ring = 2", "power -= 1, hover = 3"])).fields).toEqual({ ring: 2, power: 0, color: 0, hover: 3 });
  });

  test("a value left unfinished on the line above does not take its key", () => {
    const { fields, reports } = read(define(["ring =", "color += 1", "power = 3"]));
    expect(fields).toEqual({ ring: 0, power: 3, color: 0 });
    expect(reports).toEqual(["error 1:7-8 Expected identifier when parsing expression, got 'color'", `error 2:8-10 ${only("color")}`]);
  });

  test.each(CONFIG_KINDS)("a %s stores nothing from it", (kind) => {
    for (const key of KEYS) {
      const { fields, reports } = read(define([`${key} += 1`, "hover {", `  ${key} += 1`, "}"], kind), kind);
      expect(fields).not.toHaveProperty("color");
      expect(fields.hover ?? {}, key).not.toHaveProperty("color");
      expect(reports).toContain(`error 1:${3 + key.length}-${5 + key.length} ${only(key)}`);
      expect(reports).toContain(`error 3:${5 + key.length}-${7 + key.length} ${only(key)}`);
    }
  });
});

describe("`new KIND { … }` takes its table as its argument (I-4085)", () => {
  const RING = "define ring {\n  store size = 7\n  init(options)\n    self.size = options.size\n  end\n}\n\n";
  const FORMS = ["new ring({ size = 1 })", "new ring { size = 1 }", "new ring{ size = 1 }", "new ring  { size = 1 }"];

  test.for(FORMS)("%s in a `store`, a `local`, an assignment and a nested field", (made, context) => {
    const text = `${RING}define gadget {\n  hover {\n    power = 0\n    color = 0\n  }\n}\n\ndefine gadget.mine {\n  hover {\n    power = 2\n    color = ${made}\n    edge = 3\n  }\n}\n\nstore kept = ${made}\nstore other = 0\n\nscene start\n  local near = ${made}\n  other = ${made}\n  {kept.size} {near.size} {other.size} {gadget.mine.hover.color.size} {gadget.mine.hover.power} {gadget.mine.hover.edge}\nend\n`;
    expect(recordedScript(text, context).ContinueMaximally()).toBe("1 1 1 1 2 3\n");
  });

  test.each(FORMS)("%s is no report in a nested block or a `store`", (made) => {
    expect(read(nested(["edge = 2", `color = ${made}`, "size = 3"])).reports).toEqual([]);
    expect(read(`store thing = ${made}\n`).reports).toEqual([]);
  });

  const STRINGS = ['new ring("x")', 'new ring "x"', "new ring 'x'", "new ring [[x]]", "new ring [=[x]=]", 'new ring"x"', "new ring'x'", "new ring[[x]]"];

  test.for(STRINGS)("a string alone is the argument too: %s", (made, context) => {
    const ring = "define ring {\n  store label = \"none\"\n  init(text)\n    self.label = text\n  end\n}\n\n";
    const text = `${ring}define gadget {\n  hover {\n    color = 0\n    edge = 0\n  }\n}\n\ndefine gadget.mine {\n  hover {\n    color = ${made}\n    edge = 3\n  }\n}\n\nstore kept = ${made}\nstore other = 0\n\nscene start\n  local near = ${made}\n  other = ${made}\n  {kept.label} {near.label} {other.label} {gadget.mine.hover.color.label} {gadget.mine.hover.edge}\nend\n`;
    expect(recordedScript(text, context).ContinueMaximally()).toBe("x x x x 3\n");
    expect(read(nested(["edge = 2", `color = ${made}`, "size = 3"])).reports).toEqual([]);
    expect(read(`store thing = ${made}\n`).reports).toEqual([]);
  });

  test("the table may span lines", () => {
    const { reports } = read(nested(["color = new ring {", "  size = 1,", "}", "size = 3"]));
    expect(reports).toEqual([]);
  });

  test("the top of a definition's body refuses both forms alike", () => {
    const [paren, brace] = ["new ring({ size = 1 })", "new ring { size = 1 }"].map((made) =>
      read(define([`color = ${made}`, "power = 1"])).reports.map((report) => report.replace(/^(\w+ \d+:\d+)-\d+/, "$1")),
    );
    expect(brace).toEqual(paren);
  });
});

test("a definition written without indentation in its blocks keeps its fields beside a stray `end`", () => {
  const { fields, reports } = read(atMargin(nested(["color = 1", "end", "size = 2"])));
  expect(fields).toMatchObject({ hover: { color: 1, size: 2 }, power: 3 });
  expect(reports).toEqual([`error 3:2-5 ${STRAY_END}`]);
});
