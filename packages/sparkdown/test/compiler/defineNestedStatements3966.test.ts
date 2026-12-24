import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { DiagnosticSeverity, IGNORED_LIST_FIELD_CODE, IGNORED_STATEMENT_CODE, UNKNOWN_PROPERTY_CODE } from "../../src/compiler/types/diagnosticTypes";
import { recordedScript } from "../program/programHarness";
import { asScript, guideChapters, guideExamples } from "./guideExamples";

const MAIN = "inmemory:///main.sd";
const TYPE = "scene start\n  A coin.\nend\n\ndefine gadget {\n  ring = 0\n  hover {\n    size = 0\n  }\n}\n\n";
const NOT_A_FIELD = "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.";
const RAISED_WHEN_RUN = "This starting value raised an error when it ran: ";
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

const IF_STATEMENTS: string[][] = [
  ["if ring then print(function() return 1 end) else print(2) end"],
  ["if ring then print(function() return 1 end) else", "  print(2)", "end"],
  ["if ring then print(1) elseif power then", "  print(2)", "  print(3)", "end"],
  ["if ring then print(1) else print(2)", "end"],
  ["if ring then print(1) elseif power then print(2)", "else print(3) end"],
  ["if ring then print(1) elseif power then print(2)", "end"],
  ["if ring then print(1) elseif power then print(2)", "else", "  print(3)", "end"],
  ["if ring then return 1 else return 2 end"],
  ["if ring then return 1 else return 2", "end"],
  ["if ring then print(1); print(2) else print(3) end"],
  ["if ring then print(function() if ring then return 1 else return 2 end end)", "end"],
  ["if ring then print(1)", "else print(2) end"],
  ["if ring then", "  print(1)", "  x = 1", "else", "  -- two", "  print(2)", "", "  -- done", "end"],
  ["if ring then", "  print(1)", "else", "  if power then", "    print(2)", "  else", "    print(3)", "  end", "end"],
  ["if ring then", "  if power then print(1) else print(2)", "  end", "  print(3)", "end"],
  ["if ring then", "  print(1)", "else", "  for i = 1, 2 do", "    print(i)", "  end", "end"],
  ["if ring then", "  print(1)", "else", "  function() return 1 end", "end"],
  ["if ring then", "  print(1)", "elseif power then print(2) else print(3) end"],
  ["if ring then", "  if power then", "    print(1)", "  end", "  print(2)", "end"],
  ["if ring then", "  x = 1", "else", "  local y = 2", "end"],
  ["if ring then", "  if power then print(1) else print(2) end", "else", "  if power then print(3) end", "end"],
  ["if ring then break else continue end"],
  ["if ring then for i = 1, 2 do print(i) end else print(1) end"],
];

const IF_VALUES: string[][] = [
  ["if true then 1 else 2"],
  ["if true then 1 else", "  2"],
  ["if true then 1", "else 2"],
  ["if true then", "  1", "else", "  2"],
  ["if true then 1 elseif false then", "  2", "else", "  3"],
  ["if true then 1 elseif false then 2", "else 3"],
  ["if true then lib(1) else lib(2)"],
  ["if true then lib(1) else", "  2"],
  ["if true then lib(1)", "else lib(2)"],
  ["if true then", "  lib(1)", "else", "  lib(2)"],
  ["if true then if false then 1 else 2 else 3"],
  ["if true then", "  if false then 1 else 2", "else", "  if 1 == 2 then 3 else 4"],
  ["if true then", "  if false then 1 else lib(2)", "else", "  3"],
  ["if true then function() return 1 end else 2"],
  ["if true then function() return if true then 1 else 2 end else 3"],
];

const atMargin = (text: string) => text.replace(/^ +(?=(?:else|elseif|end)\b)/gm, "");
const glued = (lines: string[]) => lines.map((line) => line.replace(/if (\w+) then/, "if ($1)then"));
const layoutsOf = (shapes: string[][]) =>
  shapes.flatMap((lines) => [lines, glued(lines)].flatMap((shape) => [
    { lines: shape, place: (text: string) => text },
    { lines: shape, place: atMargin },
  ]));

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

test.each([
  ["a `define`", "define gadget.mine {"],
  ["a `style`", "define style.mine {"],
])("every form of an `if` statement in a nested block of %s is reported once and keeps the fields", (_name, header) => {
  const kind = header.includes("style") ? "style" : "gadget";
  const plain = reportsOf(nested(header, []), 4);
  const kept = contextOf(nested(header, []).text, kind, "mine").hover;
  for (const { lines, place } of layoutsOf(IF_STATEMENTS)) {
    const script = nested(header, lines);
    script.text = place(script.text);
    const text = script.text.slice(script.before.length);
    const found = reportsOf(script, 4);
    expect(found, text).toHaveLength(plain.length + 1);
    expect(found.filter(({ from }) => from[0]! >= 0 && from[0]! < lines.length), text).toMatchObject([{ text: NOT_A_FIELD, from: [0, 0] }]);
    expect(contextOf(script.text, kind, "mine").hover, text).toEqual(kept);
  }
});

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

  test("an `if` value may span lines and stand among other items", () => {
    const lib = "function lib(x: number): number\n  return x\nend\n\n";
    for (const { lines: value, place } of layoutsOf(IF_VALUES)) {
      for (const lines of [value, ['"x"', ...value, '"y"'], [...value, ...value]]) {
        const text = `${lib}${TYPE}define gadget.mine {\n  hover {\n${indented(["lib(0)", ...lines], "    ")}  }\n}\n`;
        expect(reported(configured(place(text))), place(text)).toEqual([]);
      }
    }
  });

  test.each([
    ["define gadget.mine {", "gadget", { size: 0, first: 5, last: 6 }, []],
    ["define style.mine {", "style", { first: "5", last: "6" }, ["Initial value must be a number, string, boolean, or reference"]],
  ] as const)("an `if` value among the fields of a block takes none of them: %s", (header, kind, kept, extra) => {
    for (const lines of [...IF_VALUES, ["if true then { a = 1 } else \"end\" -- end"], ["if true then (if false then 1 else 2) else 3"]]) {
      if (lines.join().includes("lib(") || lines.join().includes("function")) continue;
      const written = nested(header, lines);
      const own = reportsOf(written, 4).filter(({ from }) => from[0]! >= 0 && from[0]! < lines.length);
      expect(own.map(({ text }) => text), lines.join("\n")).toEqual(extra);
      if (kind === "style") expect(contextOf(written.text, kind, "mine").hover, lines.join("\n")).toMatchObject(kept);
      const field = nested(header, [`x = ${lines[0]}`, ...lines.slice(1)]);
      expect(reportsOf(field, 4).map(({ text }) => text.slice(0, 20)), lines.join("\n")).not.toContain("This block is missing");
    }
  });

  test("the entries after an `if` value whose arms are calls are kept", (context) => {
    const value = ["if true then lib(1) else lib(2)"];
    for (const lines of [value, ["if true then", "  lib(1)", "else", "  lib(2)"], [...value, ...value]]) {
      const styled = contextOf(nested("define style.mine {", lines).text, "style", "mine").hover;
      expect(styled, lines.join("\n")).toMatchObject({ first: "5", last: "6" });
      const items = [...lines, '"kept"', "{ size = 9 }"];
      const at = lines.length > value.length && lines[0] === value[0] ? 2 : 1;
      const text = `function lib(x: number): number\n  return x\nend\n\n${TYPE.replace("A coin.", `{gadget.mine.hover[1]} {gadget.mine.hover[${at + 1}]} {gadget.mine.hover[${at + 2}].size}`)}define gadget.mine {\n  hover {\n${indented(items, "    ")}  }\n}\n`;
      expect(recordedScript(text, context).ContinueMaximally(), lines.join("\n")).toContain("1 kept 9");
    }
  });

  const readsOf = (text: string, from: number) => {
    const registry = new SparkdownDocumentRegistry(["references", "semantics"]);
    registry.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
    const reads: string[] = [];
    registry.tree(MAIN)!.iterate({
      enter: ({ name, from: start, to }) => {
        if (start >= from && to > start) reads.push(`${name} ${start - from} ${to - from}`);
      },
    });
    for (const kind of ["references", "semantics"] as const) {
      for (const at = registry.annotations(MAIN)[kind].iter(); at.value; at.next()) {
        if (at.from >= from) reads.push(`${kind} ${text.slice(at.from, at.to)} ${at.from - from} ${JSON.stringify(at.value.type)}`);
      }
    }
    return reads;
  };
  const FIELDS_BELOW = ["last = sword", "inner {", "  size = sword", "  { edge = sword }", "}", "{ size = sword }", 'width = "12px"', "border = { text-color = 1 }", '"0.3s"', "sword"];
  const LINES_BELOW = [
    FIELDS_BELOW,
    ["inner {", "  size = sword", "}"],
    ["{ size = sword }"],
    ["sword", "last = sword"],
    ["-- a note", "sword"],
    ['"0.3s"'],
    ["a.b = sword"],
    ["do", "  print(1)", "end", "last = sword"],
    ["return 1", "last = sword"],
    ["opacity 0.5"],
    ["color: red"],
    ['font "Arial"'],
    ["my-key = 1"],
    ["(> text) { size = 1 }"],
    ['["key"] = sword'],
    ["function spin() return 1 end"],
    ["new ring { size = 1 }"],
    ["if ok then 1 else sword", "sword"],
    ["local a = 1"],
  ];
  const below = (header: string, lines: string[], under: string[]) => {
    const above = `${header}\n  deep {\n    { size = 1 }\n${indented(lines, "    ")}`;
    return { above, text: `${above}${indented(under, "    ")}  }\n  after = sword\n}\n` };
  };
  const readsBelow = (header: string, lines: string[], under = FIELDS_BELOW) => {
    const { above, text } = below(header, lines, under);
    return readsOf(text, above.length);
  };
  const reportsBelow = (header: string, lines: string[], under: string[]) => {
    const { above, text } = below(header, lines, under);
    const line = above.split("\n").length - 1;
    return reported(configured(text))
      .filter(({ from, text }) => from[0]! >= line && !text.startsWith(RAISED_WHEN_RUN))
      .map(({ from, to, ...rest }) => ({ ...rest, from: [from[0]! - line, from[1]], to: [to[0]! - line, to[1]] }));
  };

  test.each(["2", "other", "stats.max", "-1", "count + 1", "best(2)", "(1)"])(
    "what is written below an `if` value ending in `%s` is read as it is below a `1`",
    (arm) => {
      const values = [[`if ok then 1 else ${arm}`], ["if ok then", "  1", "else", `  ${arm}`], ["if ok then 1 else", `  if ok then 2 else ${arm}`]];
      for (const header of ["define gadget {", "define style.mine {"]) {
        expect(readsBelow(header, ["1"]).length).toBeGreaterThan(5);
        for (const under of LINES_BELOW) {
          for (const value of values) {
            const text = [...value, ...under].join("\n");
            expect(readsBelow(header, value, under), text).toEqual(readsBelow(header, ["1"], under));
            expect(reportsBelow(header, value, under), text).toEqual(reportsBelow(header, ["1"], under));
          }
          const twice = values.flat();
          expect(readsBelow(header, twice, under), twice.join("\n")).toEqual(readsBelow(header, ["1"], under));
        }
      }
    },
  );

  test("the lines of an `if` statement are no fields of the block, and the fields below it keep their references", () => {
    const lines = ["if ok then", "  height = 3", "end"];
    for (const header of ["define gadget {", "define style.mine {"]) {
      expect(readsBelow(header, lines), header).toEqual(readsBelow(header, ["print(1)"]));
      const reads = readsOf(below(header, lines, FIELDS_BELOW).text, 0);
      expect(reads.filter((read) => read.includes("deep.")).length, header).toBeGreaterThan(0);
      expect(reads.filter((read) => read.includes("deep.height")), header).toEqual([]);
    }
  });

  test("an `else` arm of several statements and two unindented shapes, and a block comment before the `end`, are outside the limit", () => {
    const OUTSIDE = [
      "    if ring then\n      print(1)\n    else\n      print(2)\n      print(3)\n    end\n",
      "    if ring then\n      print(1)\n    else\n      print(2)\n      --[[\n        note\n      ]]\n    end\n",
      "    if ring then\n      print(1)\n    else\n      print(2)\n      --[[ a ]] --[[ b ]]\n    end\n",
      "    if ring then\n      print(1)\n    else\n      print(2)\n      --[[ a ]] end\n",
      "    if true then\n      if false then 1 else best(2)\nelseif false then\n      3\nelse\n      4\n",
      "if true then\n1\nelse if false then 1 else 2\nlate = 7\n",
      "if true then\n1\nelse if false then 1 else best(2)\nlate = 7\n",
    ];
    const seen = OUTSIDE.map((lines) => {
      const text = `${TYPE}define style.mine {\n  hover {\n    first = 5\n${lines}    last = 6\n  }\n}\n`;
      return [reported(configured(text)).map(({ text: message }) => message), contextOf(text, "style", "mine").hover];
    });
    expect(seen).toEqual([
      [
        [
          "Initial value must be a number, string, boolean, or reference",
          "This define is missing its closing `}`: `define KIND.NAME [as PARENT] { … }`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this define.",
          "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "Expected <eof>, got 'end'"
        ],
        {
          "first": "5"
        }
      ],
      [
        [
          "Initial value must be a number, string, boolean, or reference",
          "This define is missing its closing `}`: `define KIND.NAME [as PARENT] { … }`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this define.",
          "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "Expected <eof>, got 'end'"
        ],
        {
          "first": "5"
        }
      ],
      [
        [
          "Initial value must be a number, string, boolean, or reference",
          "This define is missing its closing `}`: `define KIND.NAME [as PARENT] { … }`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this define.",
          "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "Expected <eof>, got 'end'"
        ],
        {
          "first": "5"
        }
      ],
      [
        [
          "Initial value must be a number, string, boolean, or reference",
          "This define is missing its closing `}`: `define KIND.NAME [as PARENT] { … }`. Without it, every line up to the next `scene` or `branch`, or the end of the file, is read as part of this define.",
          "This block is missing its closing `}`. Without it, every line up to the next `}`, the next `scene` or `branch`, or the end of the file is read as part of this block.",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "statement must be inside a scene or branch; the top level holds declarations only",
          "Expected <eof>, got 'end'"
        ],
        {
          "first": "5"
        }
      ],
      [
        [
          "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."
        ],
        {
          "first": "5"
        }
      ],
      [
        [
          "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."
        ],
        {
          "first": "5",
          "last": "6"
        }
      ],
      [
        [
          "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."
        ],
        {
          "first": "5",
          "last": "6"
        }
      ]
    ]);
  });

  test("an `if` left without its `end` keeps the fields above it", () => {
    const written = nested("define style.mine {", ["if ring then", "  print(1)"]);
    expect(reportsOf(written, 4).filter(({ from }) => from[0]! >= 0)).toHaveLength(1);
    expect(contextOf(written.text, "style", "mine").hover).toEqual({ first: "5" });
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

describe("a declaration written inside a configuration definition gets one report", () => {
  const OPENINGS = [["define style.other", "style"], ["layout other", "layout"], ["screen other", "screen"], ["component other", "component"]];
  const HEADERS = ["define style.mine", "override style", "override style.mine", "replace style.mine", "define animation.mine", "override animation"];
  const PLACES: [string, string[], string[], string?][] = [
    ["at the top of the body", [], []],
    ["in a nested block", ["hover {"], ["}"]],
    ["in a block two levels deep", ["hover {", "inner {"], ["}", "}"]],
    ["in a table value of a nested block", ["hover {", "edge = {"], ["}", "}"], "a define"],
    ["in a loop of a nested block", ["hover {", "while true do"], ["end", "}"], "a while loop"],
  ];

  test.each(PLACES)("%s", (_, before, after, position) => {
    for (const header of HEADERS) {
      const base = /^(?:override|replace) \S+\./.test(header) ? `define ${header.split(" ")[1]} {\n}\n\n` : "";
      for (const [opening, keyword] of OPENINGS) {
        const lines = [`${header} {`, ...before, `${opening} {`, "}", ...after, "}"];
        const text = `scene start\n  A coin.\nend\n\n${base}${lines.join("\n")}\n`;
        const at = text.split("\n").indexOf(`${opening} {`);
        const found = reported(configured(text)).filter(({ from }) => from[0] === at).map(({ text: message }) => message);
        const expected = position ? `'${keyword}' is a top-level declaration and cannot be written inside ${position}` : NOT_A_FIELD;
        expect(found, `${header}: ${opening}`).toEqual([expected]);
      }
    }
  });
});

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
