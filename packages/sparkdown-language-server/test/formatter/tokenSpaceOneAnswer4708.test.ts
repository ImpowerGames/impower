import { compileScript, describeRoot, errorsOf, warningsOf } from "@impower/sparkdown/test/program/programHarness";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const LAYOUT_WARNING = "Statement spans multiple lines; use indentation to silence";

const compiled = (text: string) => {
  const { program } = compileScript(text);
  return {
    errors: errorsOf(program).map(([, message]) => message),
    warnings: warningsOf(program)
      .map(([, message]) => message)
      .filter((message) => message !== LAYOUT_WARNING),
    instructions:
      program.chunks &&
      describeRoot(program.chunks)
        .filter((line) => /^\s+\d+: /.test(line))
        .map((line) => line.replace(/function@[-\d,]+/g, "function")),
  };
};

const expectFormat = (source: string, expected = source) => {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(formatSource(once)).toBe(once);
  expect(tokenChange(source, once)).toBeUndefined();
  const program = compiled(source);
  expect(program.errors).toEqual([]);
  expect(compiled(once)).toEqual(program);
};

const PRELUDE = `store x = 1
store y = 2
store t = {}

function mk(value)
  return mk
end

`;

const inFunction = (...lines: string[]) =>
  `${PRELUDE}function f()\n${lines.map((line) => `  ${line}\n`).join("")}end\n\nscene start\n  & f()\nend\n`;

const WHILE = ["while", "do n = 1 end"] as const;
const FOR = ["for i in", "do n = 1 end"] as const;
const IF = ["if", "then n = 1 end"] as const;
const ELSEIF = ["if x then n = 2 elseif", "then n = 1 end"] as const;

describe("a call whose argument is on the next line gets its final form in one run (I-4700)", { timeout: 60_000 }, () => {
  test.for([
    ["mk", '"x"', 'mk"x"'],
    ["mk", "'x'", 'mk"x"'],
    ["mk", "[[x]]", "mk[[x]]"],
    ["mk", "{ 1 }", "mk{ 1 }"],
    ["mk(1)", '"x"', 'mk(1)"x"'],
    ["mk(1)", "{ 1 }", "mk(1){ 1 }"],
    ['mk "a"', '"b"', 'mk"a""b"'],
    ["not mk", '"x"', 'not mk"x"'],
  ])("%s with %s in a while header", ([callee, argument, joined]) => {
    const [open, close] = WHILE;
    expectFormat(inFunction(`${open} ${callee}`, `${argument} ${close}`), inFunction(`${open} ${joined} ${close}`));
  });

  test.for([IF, ELSEIF])("%s with an argument on the next line settles in one run", ([open, close]) => {
    for (const argument of ['"x"', "{ 1 }"]) {
      const source = inFunction(`${open} mk`, `${argument} ${close}`);
      const once = formatSource(source);
      expect(formatSource(once)).toBe(once);
      expect(tokenChange(source, once)).toBeUndefined();
      expect(compiled(once)).toEqual(compiled(source));
    }
  });
});

const CONDITIONS = [
  'mk "x"',
  "mk { 1 }",
  "mk { 1, 2 }",
  "mk { a = 1, b = { 2 } }",
  "mk { 1 , }",
  "x == { 1 } or y",
  "x and .5",
  "x > .5",
  ".5 > x",
  "- x",
  "x == - 1",
  "x - y",
  "x == # t",
  't . a "b"',
  "t . a . b",
  "mk ( x , - y )",
  'x .. "a" == "b"',
  "not ( x or y )",
  "if x then .5 else .6",
  "match x | 1 => { 2 } end == y",
];

describe("a header reads the same wherever its line breaks were", { timeout: 60_000 }, () => {
  test.for([WHILE, FOR, IF, ELSEIF].flatMap(([open, close]) => CONDITIONS.map((condition) => ({ open, close, condition }))))(
    "$open $condition",
    ({ open, close, condition }) => {
      const onOneLine = inFunction(`${open} ${condition} ${close}`);
      const expected = formatSource(onOneLine);
      const joinedAt = [...condition.matchAll(/ /g)].filter(({ index }) => {
        const source = inFunction(`${open} ${condition.slice(0, index)}`, `${condition.slice(index + 1)} ${close}`);
        const once = formatSource(source);
        expect(formatSource(once)).toBe(once);
        expect(tokenChange(source, once)).toBeUndefined();
        const program = compiled(source);
        if (program.errors.length === 0) expect(compiled(once)).toEqual(program);
        if (once.split("\n").length > expected.split("\n").length) return false;
        expect(once).toBe(expected);
        return true;
      });
      if (open === WHILE[0]) expect(joinedAt.length).toBeGreaterThan(0);
      expect(compiled(expected)).toEqual(compiled(onOneLine));
    },
  );

  test.for(["{g = function () while x", "{ g = function () while x"])("a table on one line but for the header it holds: %s", (open) => {
    for (const close of ["end end}", "end end, }"]) {
      expectFormat(
        inFunction(`t = ${open}`, `and y do n = 1 ${close}`),
        inFunction("t = { g = function () while x and y do n = 1 end end }"),
      );
    }
  });

  test("a range that holds part of a header leaves its lines alone", () => {
    const source = "function f()\n  while x\n    and y\n    and z do n = 1 end\nend\n";
    const range = { start: { line: 2, character: 0 }, end: { line: 3, character: 7 } };
    expect(formatSource(source, { range })).toBe(source);
  });
});

const inScene = (...lines: string[]) =>
  `${PRELUDE}scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

describe("a space before a number that starts with a dot stays (I-4707)", { timeout: 60_000 }, () => {
  test.for([
    ["plural .5", inScene("plural .5", '  | one => "A."', '  | other => "B."', "end")],
    ["match .5", inScene("match .5", '  | 1 => "A."', '  | other => "B."', "end")],
    ["match -1", inScene("match -1", '  | 1 => "A."', '  | other => "B."', "end")],
    ["if .5 > n then", inScene("local n = 1", "if .5 > n then", '  "A."', "elseif .5 < n then", '  "B."', "end")],
    ["until .5 < n", inScene("local n = 1", "repeat", "  n = n + 1", "until .5 < n")],
    ["while .5 > n do", inFunction("while .5 > x do x = 3 end")],
    ["return .5", inFunction("return .5")],
    ["and, or and not", inFunction("x = x and .5 or not .5")],
    ["then and else", inFunction("x = if x then .5 else .5")],
    ["an operator", inFunction("x = x + .5", "x += .5", "x = x > .5")],
    ["a comma", inFunction("x = math.max(1, .5)", "t = { 1, .5 }")],
  ])("%s", ([, source]) => expectFormat(source!));

  test("a name after a dot still joins", () => {
    expectFormat(inFunction("x = t. a", "x = t .a", "x = ( .5 )"), inFunction("x = t.a", "x = t.a", "x = (.5)"));
  });
});
