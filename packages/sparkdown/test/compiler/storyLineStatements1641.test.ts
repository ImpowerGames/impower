import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { officialErrorList } from "./officialSyntax";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";
import { coded, reportText } from "../reportText";

const SCENE = "scene start\n  ";

const syntaxErrors = (source: string): string[] =>
  Object.values(compileScript(source).program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(({ range: { start, end }, code, data, message }) => `${start.line}:${start.character}-${end.line}:${end.character} ${reportText({ code, message, data })}`)
    .filter((error) => !/ (?:top-level-statement|(?:local-outside|store-inside|definition-inside|declaration-inside)-flow|no-start-scene)\b/.test(error))
    .sort();

const shifted = (errors: string[], line: number, column: number): string[] =>
  errors
    .map((error) => error.replace(/^(\d+):(\d+)-(\d+):(\d+)/, (_, l, c, m, d) => `${+l + line}:${+c + column}-${+m + line}:${m === l ? +d + column : d}`))
    .map((error) => error.replace(/at column (\d+)/, (_, c) => `at column ${+c + column}`))
    .map((error) => error.replace(/at line (\d+)/, (_, l) => `at line ${+l + line}`))
    .sort();

const lineNodes = (source: string, from: number): string[] => {
  const nodes: string[] = [];
  const to = source.indexOf("\n", from);
  for (const node of topLevelNodes(parseSource(source))) {
    if (node.to > from && node.from < to && node.name !== "Newline") nodes.push(`${node.name.replace(/_c\d+$/, "")} ${source.slice(node.from, node.to).trim()}`);
  }
  return nodes;
};

const shownText = (source: string): string[] => {
  const text: string[] = [];
  parseSource(source).iterate({
    enter: ({ name, from, to }) => {
      if (name === "TextChunk") text.push(source.slice(from, to));
    },
  });
  return text;
};

const REJECTED = [
  "x = 1 ? 2",
  "x = 1; hello",
  "x = 1; He left the room",
  "x = 1;; y = 2",
  "x = 1; * 2",
  "x = 1; \\ note",
  "x = 1; then he left",
  "x = 1; y == 2",
  "x = 1; 5; y = 2",
  "x = 1 then he left",
  "x = (a ]",
  "x = { 1 ); y = 2",
  "x = 1 } y",
];

describe("a story line reports Luau's errors for what follows its first statement", () => {
  test.each(REJECTED)("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(syntaxErrors(`${line}\nscene start\nend\n`)).toEqual(shifted(official, 0, 0));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });

  test.each([
    "local x = 1; hello",
    "local x = 1;; local y = 2",
    "local; y = 2",
    "local x = 1; \\ note",
    "local x = 1 ? 2",
    "local x = 1 2; y = 3",
    "local x = 1 2,",
    "local x hello there",
    "local x = 1 # tag",
    "local x = 1 --[[c]] hello",
    "local x --[[c]] hello",
    "local x = 1 then he left",
    "local x = (a ]",
    "local x = 1 ) y",
  ])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });
});

describe("text after a block's `end` is Luau on a line that begins with a declaration or an assignment", () => {
  test.each([
    "x = 1; if x == 1 then y = 3 end He left",
    "local x = 1; do y = 2 end Hello there",
    "x = 1 for i = 1, 2 do y = i end He left",
    "x = 1; do y = 2 end [[pic]]",
    "x = 1; while x < 2 do x += 1 end 5; y = 2",
    "local q = 1 repeat x += 1 until x > 2 He (quietly) left",
  ])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(shifted(official, 1, 2));
    expect(shownText(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(["Shown."]);
  });
});

const OPENS_BLOCK = /^(?:if|for|while|do|repeat) /;
const marked = (line: string) => (OPENS_BLOCK.test(line) ? `& ${line}` : line);
const markWidth = (line: string) => marked(line).length - line.length;

describe("an option's line reports Luau's errors and shows nothing of what Luau rejects", () => {
  test.each(["x = 1; hello", "x = 1 ? 2", "local x = 1 hello", "x = 1; y(1) hello", "x = 1; 5; y = 2", "do x = 1; hello end", "x = 1; y = 2 ]", "x = (a ]; y = 1", "do x = 1; y = 2 ] end", "x = 1;; y = 2", "do x = 1 end;; y = 2"])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    const source = `scene start\n  cycle\n  | ${marked(line)}\n  | Shown.\n  end\nend\n`;
    expect(syntaxErrors(source)).toEqual(shifted(official, 2, 4 + markWidth(line)));
    expect(shownText(source)).toEqual(["Shown."]);
  });

  test.each([
    "x = 1; if a ? b then y = 2 end",
    "x = 1; while a ? b do y = 2 end",
    "x = 1; for i = 1, ? do y = 2 end",
    "x = 1; repeat y = 2 until a ? b",
    "if a ? b then y = 2 end",
    "if a then x = 1 elseif b ? then y = 2 end",
    "do x = 1; y = (2 end",
    "x = 1; local function f() return 1 ? 2 end",
    "x = if a then 1; y = 2",
    "repeat x = 1 until if a then b",
    "while if a then b do y = 2 end",
    "do y = a. end",
    "x = 1; y = 2 Hello there.",
    "x = 1; y(1) hello.",
    "x = 1; y = z.w.",
    "x = a:",
    "x = 1; y = a:",
    "local function f() print(if a then b) end",
    "local function (a) end",
  ])("%s, whose error is in a block's header or at its end", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    const starts = (errors: string[]) => errors.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    expect(starts(syntaxErrors(`scene start\n  cycle\n  | ${marked(line)}\n  | Shown.\n  end\nend\n`))).toEqual(starts(shifted(official, 2, 4 + markWidth(line))));
  });

  const HEADERS: [string, (value: string) => string][] = [
    ["an `if`", (value) => `if ${value} then y = 2 end`],
    ["an `elseif`", (value) => `if c then y = 1 elseif ${value} then y = 2 end`],
    ["a `while`", (value) => `while ${value} do y = 2 end`],
    ["a numeric `for`", (value) => `for i = 1, ${value} do y = 2 end`],
    ["a `for … in`", (value) => `for k in ${value} do y = 2 end`],
    ["an `until`", (value) => `repeat y = 2 until ${value}`],
  ];

  test.each(HEADERS.flatMap(([name, block]) => ["a.", "(if a then b)", "a ? b"].map((value) => [name, value, block(value)] as const)))("%s with `%s` has Luau's errors alone", (_name, _value, block) => {
    const starts = (errors: string[]) => errors.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    for (const line of [block, `x = 1; ${block}`]) {
      const official = officialErrorList(`${line}\n`);
      expect(official.length).toBeGreaterThan(0);
      expect(starts(syntaxErrors(`scene start\n  cycle\n  | ${marked(line)}\n  | Shown.\n  end\nend\n`))).toEqual(starts(shifted(official, 2, 4 + markWidth(line))));
      expect(starts(syntaxErrors(`scene start\n  match n\n  | 0 => ${marked(line)}\n  | 1 => Shown.\n  end\nend\n`))).toEqual(starts(shifted(official, 2, 9 + markWidth(line))));
    }
  });

  const POSITIONS: ((value: string) => string)[] = [
    (value) => `x = 1; y = ${value}`,
    (value) => `local x: number = ${value}; y = 1`,
    (value) => `x = 1; f(${value})`,
    (value) => `x, y = 1, ${value}`,
    (value) => `do local z = ${value} end`,
    (value) => `local function g() print(${value}) end`,
    (value) => `function g() local z = ${value} end`,
    (value) => `x = function() return ${value} end; y = 1`,
  ];
  const FAULTS = ["a.", "(if a then b)", "a ? b", "1 +", "a[]", "f(,a)", "(a :: )", "function(a,) end", "function(a: ) end", "a or or b"];

  test.each(FAULTS)("`%s` has Luau's errors alone wherever a value stands", (fault) => {
    const starts = (errors: string[]) => errors.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    for (const position of POSITIONS) {
      const line = position(fault);
      const official = officialErrorList(`${line}\n`);
      expect(official.length, line).toBeGreaterThan(0);
      expect(starts(syntaxErrors(`scene start\n  cycle\n  | ${marked(line)}\n  | Shown.\n  end\nend\n`)), line).toEqual(starts(shifted(official, 2, 4 + markWidth(line))));
    }
  });

  test.each([
    ["return a. end", ["2:25 Expected identifier, got 'end'", "2:28 Expected 'end' (to close 'function' at line 3), got <eof>"]],
    ["return (1 end", ["2:25 Expected ')' (to close '(' at column 23), got 'end'"]],
    ["print(if a then b) end", ["2:32 Expected 'else' when parsing if then else expression, got ')'"]],
  ])("a function that is an option's value: `function() %s`", (body, errors) => {
    const starts = (found: string[]) => found.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    expect(starts(syntaxErrors(`scene start\n  cycle\n  | function() ${body}\n  | Shown.\n  end\nend\n`))).toEqual(errors);
    expect(starts(syntaxErrors(`scene start\n  match n\n  | 0 => function() ${body}\n  | 1 => Shown.\n  end\nend\n`)).length).toBe(errors.length);
  });

  test.each([
    ["function() return (1 end", ["1:29 Expected ')' (to close '(' at column 27), got 'end'"]],
    ["function() return a. end", ["1:29 Expected identifier, got 'end'", "2:2 Expected 'end' (to close 'function' at line 2), got '|'"]],
  ])("a `match` header is not part of an option: %s", (header, errors) => {
    expect(syntaxErrors(`scene start\n  match ${header}\n  | 0 => Zero.\n  | other => Other.\n  end\nend\n`).map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "))).toEqual(errors);
  });

  test("an option of a `match` with a call for a name has the one error for its name", () => {
    const errors = syntaxErrors("scene start\n  match x\n  | f(function() x = 1 end) => Zero.\n  | other => Other.\n  end\nend\n");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(coded("unnamed-match-option"));
  });

  test("a block that holds story text is read around the text", () => {
    const source = "scene start\n  cycle\n  | x = 1; if a ? b then\n      Hello; there.\n      x = 1; hello\n    end\n  | Shown.\n  end\nend\n";
    expect(syntaxErrors(source).map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "))).toEqual([
      "2:16 Expected 'then' when parsing if statement, got '?'",
      "2:18 Incomplete statement: expected assignment or a function call",
      "2:20 Expected identifier when parsing expression, got 'then'",
      "4:13 Incomplete statement: expected assignment or a function call",
    ]);
    expect(shownText(source)).toEqual(["Hello; there.", "Shown."]);
  });

  test.each(["x = (2", "x = 1; y = (2", "x = 1; y = {2", "x = 1; y("])("%s, whose bracket stays open", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`scene start\n  cycle\n  | ${line}\n  | Shown.\n  end\nend\n`)).toEqual(shifted(official, 2, 4));
  });
});

describe("a `;` after an alternator's `end` begins the next statement", () => {
  test.each([
    ["on the last option's line", "scene start\n  if y then\n    x = 5\n    cycle\n    | a\n    | x = 1 end ; x = 3\n  end\nend\n"],
  ])("%s", (_name, source) => {
    expect(syntaxErrors(source)).toEqual([]);
  });
});

describe("a marked statement with an error in an option reports it once (I-4257)", () => {
  const STATEMENTS = ["a = (2 ]", "a = 2 $", "a = (2"];
  test.each(STATEMENTS)("& %s", (statement) => {
    const official = officialErrorList(`${statement}\n`);
    expect(official).toHaveLength(1);
    const message = (error: string) => error.replace(/^\S+ /, "").replace(/at (?:line|column) \d+/, "at N");
    const start = Number(/^0:(\d+)/.exec(official[0]!)![1]);
    for (const [head, option, line, column] of [
      ["queue", `| & ${statement}`, 2, 6],
      ["cycle", `| & ${statement}`, 2, 6],
      ["match n", `| 1 =>\n    & ${statement}`, 3, 6],
    ] as const) {
      const errors = syntaxErrors(`scene start\n  ${head}\n  ${option}\n  end\nend\n`);
      expect(errors, head).toHaveLength(1);
      expect(message(errors[0]!), head).toBe(message(official[0]!));
      expect(errors[0]!.startsWith(`${line}:${start + column}-`), `${head} ${errors[0]}`).toBe(true);
    }
  });
});

describe("a misplaced `store` in an option has its errors once", () => {
  test("a missing `else`", () => {
    const errors = syntaxErrors("scene start\n  cycle\n  | store x = (if a then b)\n  | Shown.\n  end\nend\n");
    expect(errors.filter((error) => error.includes("'else'"))).toHaveLength(1);
  });
});

describe("a statement in an option of an option reports its error once", () => {
  test("a nested `cycle`", () => {
    const source = "scene start\n  cycle\n  | cycle\n    | x = 1; hello\n    | Shown.\n    end\n  end\nend\n";
    expect(syntaxErrors(source)).toEqual(shifted(officialErrorList("x = 1; hello\n"), 3, 6));
  });
});

describe("a divert that ends a line of statements", () => {
  test.each(["local x = 1", "local x: number = 1", "x = 1", "local x = 1; local y = x", "x = 1; f()", "& f()"])("%s -> other has no error", (line) => {
    expect(syntaxErrors(`function f() return 1 end\n${SCENE}${line} -> other\nend\nscene other\n  Shown.\nend\n`)).toEqual([]);
  });

  test.each(["if x == 0 then", "for i = 1, 2 do"])("a divert and an `end` after `y = 1`, below `%s`, reports the `end`, as a bare divert does", (head) => {
    const messages = (body: string) =>
      syntaxErrors(`${SCENE}${head}\n    ${body}-> other end\n  end\n  Shown.\nend\nscene other\n  Shown.\nend\n`).map((error) => error.replace(/^\S+ /, ""));
    expect(messages("y = 1 ")).toEqual(messages(""));
    expect(messages("").join()).toContain(coded("text-after-divert-target", { text: "end" }));
  });
});

describe("text left over after a declaration that ends in a `.` is reported once, in Luau's words", () => {
  const line = "local x = 1 He left.";
  test.each([
    ["before a line of story", "  Shown.\n"],
    ["before the scene's `end`", ""],
    ["before another statement", "  local y = 2\n"],
  ])("%s", (_name, after) => {
    const starts = (errors: string[]) => errors.map((error) => error.replace(/-[0-9]+:[0-9]+ /, " "));
    const found = syntaxErrors(`${SCENE}${line}\n${after}end\n`);
    expect(starts(found)).toEqual(starts(shifted(officialErrorList(`${line}\n`), 1, 2)));
    expect(found).toEqual([
      "1:14-1:16 Incomplete statement: expected assignment or a function call",
      "1:17-1:22 Incomplete statement: expected assignment or a function call",
      "1:22-2:0 Expected identifier, got <eof>",
    ]);
  });
});

describe("a call left open on a story line reports Luau's error at that line", () => {
  test.each(["x = 1; y(", "x = 1; y(z; w = 2", "x = 1; y(z, w", "local x = 1 y(z"])("%s", (line) => {
    const official = officialErrorList(`${line}\n`);
    expect(official.length).toBeGreaterThan(0);
    expect(syntaxErrors(`${SCENE}${line}\n  Shown.\nend\n`)).toEqual(shifted(official, 1, 2));
  });
});

describe("each statement of a story line has its own extent", () => {
  test.each([
    ["in top-level code", "", "store"],
    ["in a scene", SCENE, "local"],
  ])("%s", (_name, before, keyword) => {
    const source = `${before}${keyword} n = 5; ${keyword} q = 1; get() m = 2\n${before ? "end\n" : ""}`;
    expect(lineNodes(source, before.length)).toEqual([
      `LuauSparkdownVariableDefinition ${keyword} n = 5`,
      "LuauSparkdownStatementSeparator ;",
      `LuauSparkdownVariableDefinition ${keyword} q = 1`,
      "LuauSparkdownStatementSeparator ;",
      "LuauSparkdownExplicitStatement get()",
      "LuauSparkdownReassignment m = 2",
    ]);
  });

  test.each(["store", "const", "local"])("a call before `%s`", (keyword) => {
    expect(lineNodes(`n = 1; get() ${keyword} q = 1\n`, 0)).toEqual([
      "LuauSparkdownReassignment n = 1",
      "LuauSparkdownStatementSeparator ;",
      "LuauSparkdownExplicitStatement get()",
      `LuauSparkdownVariableDefinition ${keyword} q = 1`,
    ]);
  });
});
