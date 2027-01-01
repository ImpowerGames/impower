import type { SyntaxNodeRef } from "@lezer/common";
import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";
import { officialSyntaxErrors } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const errorsOf = (text: string) => new LuauUnitCompile(text, NOT_SYNTAX_IN_STORY).cold.map((report) => report.text);

const COMMENT = /^Luau\w*(?:Block|Line|Operator)Comments?$/;
const SPACE = /Whitespace$|^Newline$/;
const PART = /_(?:begin|content|end|c\d+)$/;

function shapeOf(text: string): string {
  const parts: string[] = [];
  parseSource(text).iterate({
    enter: ({ name }: SyntaxNodeRef) => {
      if (COMMENT.test(name)) return false;
      if (!SPACE.test(name) && !PART.test(name)) parts.push(`(${name}`);
      return undefined;
    },
    leave: ({ name }: SyntaxNodeRef) => {
      if (!COMMENT.test(name) && !SPACE.test(name) && !PART.test(name)) parts.push(")");
    },
  });
  return parts.join(" ");
}

const HEAD = `store a = true
store b = true
store z = false
store t = { 1, k = { k = 7 } }
function id(v)
  return v
end
function pick(v)
  return t
end
`;

const functions = (bodies: string[]) => bodies.map((body, i) => `function f${i}(c)\n${body}\nend\n`).join("");
const withoutComments = (text: string) => text.replace(/ *--\[(=*)\[.*?\]\1\] */g, "");
const story = (bodies: string[]) =>
  `${HEAD}${functions(bodies)}scene start\n${bodies.map((_, i) => `  ${i} is {f${i}(true)}.`).join("\n")}\nend\n`;

function play(text: string, context: RecordingContext) {
  const { story: played, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: played.ContinueMaximally() };
}

const shown = (values: (string | number)[]) => ({ errors: [], output: values.map((value, i) => `${i} is ${value}.\n`).join("") });

function expectValid(bodies: string[]) {
  expect(officialSyntaxErrors(functions(bodies)).map((error) => error.message)).toEqual([]);
  expect(errorsOf(story(bodies))).toEqual([]);
}

async function expectSameScopes(bodies: string[]) {
  const result = await compareEnginesFull(functions(bodies));
  expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
}

const GAPS: [name: string, gap: string][] = [
  ["a line comment", " -- c\n    "],
  ["a block comment", " --[[c]]\n    "],
  ["a block comment and a line comment", " --[[c]] -- d\n    "],
  ["two block comments", " --[[c]] --[=[d]=]\n    "],
  ["a comment that holds a bracket", " --[====[ ] c ]====]\n    "],
  ["a comment over two lines", " --[[ c\n  d ]]\n    "],
  ["a comment line", " -- c\n    -- d\n    "],
  ["a comment before column 0", " -- c\n"],
  ["a comment that ends in `then`", " -- (c)then\n    "],
];

const CONDITIONS: [condition: (gap: string) => string, holds: boolean][] = [
  [(gap) => `c and${gap}b`, true],
  [(gap) => `z or${gap}b`, true],
  ...["1 + 1 == 2", "2 - 1 == 1", "2 * 1 == 2", "2 / 1 == 2", "2 \\ 1 == 2", "3 % 2 == 1", "2 ^ 2 == 4", "1 == 1", "1 ~= 1", "1 < 2", "2 <= 1", "2 > 1", "2 >= 1"].map(
    (text): [(gap: string) => string, boolean] => [(gap) => text.replace(/^(\d \S+) /, `$1${gap}`), !/~=|<= 1/.test(text)],
  ),
  [(gap) => `"x" ..${gap}"y" == "xy"`, true],
  [(gap) => `not${gap}z`, true],
  [(gap) => `-${gap}1 < 0`, true],
  [(gap) => `#${gap}t == 1`, true],
  [(gap) => `c ::${gap} any`, true],
  [(gap) => `not (z ::${gap} boolean) and c`, true],
  [(gap) => `c and${gap}not${gap}z`, true],
  [(gap) => `c and${gap}id(b)`, true],
  [(gap) => `c and${gap}"x"`, true],
  [(gap) => `c and${gap}{ 1 }`, true],
  [(gap) => `c and${gap}(b)`, true],
  [(gap) => `c and${gap}if b then true else false`, true],
  [(gap) => `c and${gap}t.k.k == 7`, true],
  [(gap) => `pick${gap}{ 1 }`, true],
  [(gap) => `pick${gap}"x"`, true],
  [(gap) => `pick${gap}'x'`, true],
  [(gap) => `pick${gap}[[x]]`, true],
  [(gap) => `not pick${gap}{ 1 }`, false],
  [(gap) => `pick(1) and pick${gap}[=[x]=]`, true],
];

const HEADERS: [name: string, write: (condition: string) => string][] = [
  ["an `if`", (condition) => `  if ${condition} then\n    return 1\n  end\n  return 2`],
  ["an `elseif`", (condition) => `  if z then\n    return 3\n  elseif ${condition} then\n    return 1\n  else\n    return 2\n  end`],
];

describe("a condition goes on where a comment ends the line of an operator or a callee (I-4425)", () => {
  describe.each(HEADERS)("in %s", (_, write) => {
    test.each(GAPS)("after %s", async (_, gap) => {
      const bodies = CONDITIONS.map(([condition]) => write(condition(gap)));
      expectValid(bodies);
      await expectSameScopes(bodies);
      for (const [i, body] of bodies.entries()) {
        expect(shapeOf(functions([body])), body).toBe(shapeOf(functions([write(CONDITIONS[i]![0]("\n    "))])));
      }
    });

    test("with no comment, before the argument of a call", () => {
      expectValid(["{ 1 }", '"x"', "'x'", "[[x]]", "[=[x]=]"].map((argument) => write(`pick\n    ${argument}`)));
    });

    test("and it has the value of the same condition on one line", (context) => {
      const bodies = CONDITIONS.map(([condition]) => write(condition(" -- c\n    ")));
      expect(play(story(bodies), context)).toEqual(shown(CONDITIONS.map(([, holds]) => (holds ? 1 : 2))));
    });
  });

  test("the arms of a set stay its own after such a value", (context) => {
    const heads = ["1 + -- c\n    2", "1 + --[[c]]\n    2", "not -- c\n    z", "3 :: --[[c]] --[[d]] typeof(3)"];
    const bodies = heads.map((head) => `  match ${head}\n    | 3 => return 1\n    | true => return 2\n  end`);
    expect(play(story(bodies), context)).toEqual(shown([1, 1, 2, 1]));
  });

  test("a line that begins a statement still ends a condition with no `then`", () => {
    for (const statement of ["b = 1", "id(1)", "local n = 1", "return 1"]) {
      const text = story([`  if c\n    ${statement}\n  end`]);
      expect(errorsOf(text), statement).toEqual([expect.stringContaining(`Expected 'then' when parsing if statement, got '${statement.match(/^\w+/)![0]}'`)]);
    }
  });
});

describe("an index or a member after a comment after a parenthesized value stays in the value (I-4037)", () => {
  const VALUES = ['(t)--[[c]]["k"].k', '(t) --[[c]] ["k"]--[=[d]=]["k"]', '7 == (t)--[[c]].k["k"]', '(t).k--[[c]]["k"]', "(t) --[=========[c]=========] .k .k"];
  const TABLES = ['{ (t)--[[c]]["k"].k, 2 }', '{ "x" --[[c]], [2] = 7 }', '{ 1, --[[c]] [2] = 7 }'];

  test("in a condition, a returned value and a table", async () => {
    const bodies = [...VALUES.map((value) => `  if ${value} then return 1 end`), ...VALUES.map((value) => `  return ${value}`), ...VALUES.map((value) => `  local v, w = 1, ${value}\n  return w`), ...TABLES.map((table) => `  return ${table}`)];
    expectValid(bodies);
    await expectSameScopes(bodies);
    for (const body of bodies.filter((text) => !text.includes("{"))) expect(shapeOf(functions([body])), body).toBe(shapeOf(functions([withoutComments(body)])));
  });

  test("and it is read from the value", (context) => {
    expect(play(story(VALUES.map((value) => `  if ${value} then return 1 end\n  return 2`)), context)).toEqual(shown(VALUES.map(() => 1)));
  });

  const IN_FUNCTION = ["local v = X", "local v, w = 1, X", "v, w = 1, X", "v += X", "return 1, X", "f(1, X)", "v = t[X]", "v = { a = X }", "v = 1 + X", "v = c and X", "v = not X", "v = #X", "v = X :: any", "X = 5", "X:m()", "v = if X then 1 else 2", "v = if c then X else X", "while X do break end", "repeat f() until X", "for i = X, X do f() end", "for k in X do f() end", "if c then f() elseif X then f() end", "match X\n    | 7 => f()\n  end", "v = `{X}`"];
  const IN_SCENE = ["Got {X}.", "& local v, w = 1, X", "& v = 1 + X", "& f(X)", "local v, w = 1, X", "v = X", "if X then\n    Hi.\n  end", "match X\n    | 7 => Hi.\n  end", "while X do\n    Hi.\n  end"];
  const OUTSIDE = ["store v = X\n", "store v, w = 1, X\n", "const v = X\n", "define ware.lamp {\n  size = X\n}\n"];

  test("in every place a value can stand", () => {
    const places = [...IN_FUNCTION.map((line) => functions([`  ${line}`])), ...IN_SCENE.map((line) => `scene start\n  ${line}\n  Hi.\nend\n`), ...OUTSIDE.map((line) => `${line}scene start\n  Hi.\nend\n`)];
    for (const place of places) {
      const plain = shapeOf(place.replaceAll("X", '(t)["k"].k'));
      for (const comment of ["--[[c]]", "--[====[c]====]", "--[=========[c]=========]", "--[[c]]--[=[d]=]"]) {
        const text = place.replaceAll("X", `(t)${comment}["k"]${comment}.k`);
        expect(shapeOf(text), text).toBe(plain);
      }
    }
  });

  test("in a scene and a declaration outside a function", (context) => {
    const text = (comment: string) => `store t = { k = { k = 7 } }
store n, kept = 0, (t)${comment}["k"].k
scene start
  & local a, b = 1, (t)${comment}["k"].k
  match (t)${comment}["k"].k
    | 7 => Matched {b}.
  end
  Kept {kept}, read {(t)${comment}["k"].k} and {if true then (t)${comment}["k"]${comment}["k"] else 0}.
  & n = 1 + (t)${comment}.k${comment}["k"]
  Then {n}.
  if (t)${comment}["k"].k == 7 then
    Same.
  end
end
`;
    expect(shapeOf(text("--[[c]]"))).toBe(shapeOf(text("")));
    expect(play(text("--[[c]]"), context)).toEqual({ errors: [], output: "Matched 7.\nKept 7, read 7 and 7.\nThen 8.\nSame.\n" });
  });
});

const GLUED: [before: string, condition: string][] = [
  ["", '("--")'],
  ["", "(--[[ note ]] c)"],
  ["", '("\\"--")'],
  ["", "([[ -- ]])"],
  ["", 'id"--"'],
  ['local s = "--"; ', "(c)"],
  ["--[[ -- ]] ", "(c)"],
  ["--[=========[ x ]=========] ", "(c)"],
];

const BEFORE_COMMA = ["(t).k :: any", "(t)--[[c]].k :: any", "(t)[1] + 1", "(t)--[[c]][1] + 1", "5 - -- c\n    3"];

describe("an operator after a member or a comment keeps the list going to a later `if` value (I-4037)", () => {
  const bodiesOf = (value: string) => [", ", " ,--[[c]]", ",\n    ", ", -- c\n    ", ",\n"].map((comma, i) =>
    `${i % 2 ? "  local v, w\n  v, w" : "  local v, w"} = ${value}${comma}if c then 1 else 2\n  if c then w += 6 end\n  return w`,
  );

  test.each(BEFORE_COMMA)("after `%s`", (value) => {
    const bodies = bodiesOf(value);
    expectValid(bodies);
    expect(shapeOf(functions([bodies[0]!]))).toMatch(/LuauTernaryExpression.*LuauIfBlock.*LuauReturnStatement/);
  });

  test("and the block's own arm after it opens a statement", () => {
    const wrap = (list: string) => `  local n = 1\n  if c then local v, w = ${list}, if n == 1 then 1 else 2 else while n == 9 do n = 1 end end\n  return n`;
    const bodies = ["(t)--[[c]].k :: any", "(t).k :: any", "(t).k == 1", "(t)[1] + 1", "(t)[1] .. 's'"].map(wrap);
    expectValid(bodies);
  });

  test("and past a line that begins with an operator and ends in a comment", (context) => {
    const bodies = ["5\n    - -- c\n    y", "5\n    + --[[c]]\n    y", "a\n    and -- c\n    y"].flatMap((value) =>
      [" ,--[[c]]", ",\n    "].map((comma) => `  local y = 2\n  local v, w = ${value}${comma}if c then 1 else 2 y = 9\n  return w + y`),
    );
    expectValid(bodies);
    expect(play(story(bodies), context)).toEqual(shown(bodies.map(() => 10)));
  });

  test("and the list has its value", (context) => {
    const bodies = BEFORE_COMMA.map((value) => bodiesOf(value)[0]!);
    expect(play(story(bodies), context)).toEqual(shown(bodies.map(() => 7)));
  });
});

describe("a `then` glued to its condition opens its arm whatever stands before it on the line (I-1541)", () => {
  test("a value at column 0 is the arm's", async () => {
    const write = (before: string, condition: string, after: string) => `${before}local x = if ${condition}then${after}\n1\nelse 2\nreturn x`;
    for (const after of ["", " -- c", "--c", " --[[c]]", " -- (c)then"]) {
      const bodies = GLUED.map(([before, condition]) => write(before, condition, after));
      expectValid(bodies);
      await expectSameScopes(bodies);
      for (const body of bodies) expect(shapeOf(functions([body])), body).toMatch(/\(LuauThenNextLineArm \(LuauThenOperator \) \(LuauNumericDecimal/);
    }
  });

  test("a comment that ends in `)then` opens no arm", () => {
    const write = (comment: string) => `  local x = if c then 1 ${comment}\n  else 2\n  return x`;
    const plain = shapeOf(functions([write("-- c")]));
    for (const comment of ["-- (c)then", "--(c)then", "--- (c)then", '-- "(c)then', "-- it's (c)then", "--[[ x ]] -- (c)then", "--[ (c)then"]) {
      expect(shapeOf(functions([write(comment)])), comment).toBe(plain);
    }
  });
});

const TRAILING = ["-- and then", "-- (and)then", "--- then", "--[ then", "--[=x then", "--[[ x ]] -- then", "-- a/b then", "-- (a, b) [c then"];
const LAST = ["`{`it's`}`", "-[[1]]", "3-[[1]]", "c --[=[ ]==] ]=]", "#[=[ ]] ]==]==]=]", "2", "3-1", "t[1] + 1", 'if id"--" then 2 else 1', "(if id([[ -- ]]) then 2 else 1)", "#'a\\'' "];

describe("a comment that ends in `then` leaves the line after an if expression to the block around it (I-4037)", () => {
  const write = (value: string, comment: string, clause: string) =>
    `  local x = 0\n  if c then\n    x = if z then 1 else ${value} ${comment}\n  ${clause}\n    x = 5\n  end\n  return x`;

  test.each(["else", "elseif b then"])("an `%s`", async (clause) => {
    for (const value of LAST) {
      const plain = shapeOf(functions([write(value, "-- c", clause)]));
      const bodies = TRAILING.map((comment) => write(value, comment, clause));
      expectValid(bodies);
      await expectSameScopes(bodies);
      for (const body of bodies) expect(shapeOf(functions([body])), body).toBe(plain);
    }
  });

  test("the block's own arm runs", (context) => {
    const bodies = TRAILING.flatMap((comment) => ["else", "elseif b then"].map((clause) => write("2", comment, clause)));
    expect(play(story(bodies), context)).toEqual(shown(bodies.map(() => 2)));
  });
});

const HELD_DASHES = [
  "local s = [=====[ ]====] -- ]=====]; ", "local s = [====[ ]=====] -- ]====]; ", "--[=====[ ]====] -- ]=====] ", "local s = [[\n  -- ]]; ", "--[[\n  -- ]] ", "local s = [[\n  it's -- ]]; ", 'local s = "a\\z\n  -- "; ', "local s = 'a\\z\n  --b'; ",
  "local s = `{`--`}`; ", "local s = `{ { a = '--' } }`; ", 'local s = "\\"--"; ', "local s = [[ it's -- ]]; ", "local s = @/--/; ", "local s = @/a\\/--/i; ", "local s = @`it's --`; ", 'local s = "{id("--")}"; ',
];

describe("code after a string, a comment or a regex that holds a `--` is never taken for a comment (I-4037)", () => {
  const lastDeclaration = (body: string) => {
    const shape = shapeOf(functions([body]));
    return shape.slice(shape.lastIndexOf("(LuauVariableDefinition"));
  };

  test.each(HELD_DASHES)("after %j", (held) => {
    for (const rest of ["local v =\n  if c then 1 else 2\n  return v", "local x = if c then 1 else 2\n  id(7)\n  return x"]) {
      expect(lastDeclaration(held + rest), held).toBe(lastDeclaration(rest));
    }
  });

  const INTO_CODE = ["if (c)then\n  1\n  else 2", "(function() local v =\n  if c then 1 else 2\n  return v end)()"];
  const TEXTS: [name: string, output: string, write: (code: string) => string][] = [
    ["a backtick string", "x is -- 1.\n", (code) => `& local x = \`-- {${code}}\`\n  x is {x}.`],
    ["a story line", "Note -- 1\n", (code) => `Note -- {${code}}`],
    ["a dialogue line", "Well -- 1\n", (code) => `MAN: Well -- {${code}}`],
    ["a backtick string in a function", "x is -- 1.\n", (code) => `& local f = function() local s = \`-- {${code}}\` return s end\n  x is {f()}.`],
    ["a backtick string after an escaped brace", "x is -- { 1.\n", (code) => `& local x = \`-- \\{ {${code}}\`\n  x is {x}.`],
    ["a line that goes on after a colon", "MAN -- 1: Well\n", (code) => `MAN -- {${code}}: Well`],
    ["an arm after a bar", "Hi -- 1\n", (code) => `queue\n    | Hi -- {${code}}\n    | No\n  end`],
    ["an arm after an arrow", "Hi -- 1\n", (code) => `match c\n    | true => Hi -- {${code}}\n  end`],
    ["a divert's arguments", "Note -- so Other 1.\n", (code) => `Note -- so -> other(${code})`],
  ];

  describe.each(TEXTS)("code that follows a `--` in the text of %s", (_, output, write) => {
    test.for(INTO_CODE)("is read: %s", (code, context) => {
      const text = `store c = true\nscene start\n  ${write(code)}\nend\nscene other(x)\n  Other {x}.\nend\n`;
      expect(errorsOf(text)).toEqual([]);
      expect(play(text, context)).toEqual({ errors: [], output });
    });
  });

  test("code that follows a story's block comment is read", (context) => {
    const text = "store x = 0\nstore c = true\nscene start\n  /* a\n  -- */ & x = (function() local v =\n  if c then 1 else 2\n  return v end)()\n  x is {x}.\nend\n";
    expect(errorsOf(text)).toEqual([]);
    expect(play(text, context)).toEqual({ errors: [], output: "x is 1.\n" });
  });

  test("a comment that may be code leaves the line after it as it was", () => {
    for (const comment of ["-- it's (c)then", '-- "x" (c)then', "-- t[1] (c)then"]) {
      const body = (text: string) => `  local x = if z then 1 else 2 ${text}\nid(7)\n  return x`;
      expect(shapeOf(functions([body(comment)])), comment).toContain("(LuauAccessPath (LuauAccessPart (LuauFunctionCall (LuauFunctionName ) (LuauFunctionCallParameters (PunctuationParenOpen ) (LuauNumericDecimal ) (PunctuationParenClose ) ) ) ) ) (LuauReturnStatement");
    }
  });
});

describe("a comment that ends in `=` leaves the next line to the block around it (I-4037)", () => {
  const VALUES = ["1 + 1", "function() end", "if z then 1 else 2", "c and 2", "2", "{ 2 }"];
  const COMMENTS = ["-- x =", "--[=", "--[[ x ]] --[=", "--[==", "-- x +=", "--=", "--[[ x ]] -- for i =", "-- a/b =", "--[=x ="];
  const write = (value: string, comment: string) => `  local n = 1\n  local v = ${value} ${comment}\n  if v then n = 7 end\n  return n`;

  test("a statement after a declaration is read as after any comment", async () => {
    for (const value of VALUES) {
      const plain = shapeOf(functions([write(value, "-- c")]));
      const bodies = COMMENTS.map((comment) => write(value, comment));
      expectValid(bodies);
      await expectSameScopes(bodies);
      for (const body of bodies) expect(shapeOf(functions([body])), body).toBe(plain);
    }
  });

  test("the statement runs, and a value on the line after an operator is still its value", (context) => {
    const bodies = [...VALUES.map((value) => write(value, "-- x =")), "  local s = `{`--`}`; local n =\nif s then 7 else 2\n  return n", "  local n = -- x =\n    7\n  return n"];
    expect(play(story(bodies), context)).toEqual(shown(bodies.map(() => 7)));
  });
});

describe("a comment between `local` and `function` keeps the function with its attribute (I-1755)", () => {
  const MODIFIERS = ["local --[[c]] function", "local--[[c]]function", "local --[[c]] --[=[d]=] function", "local --[=========[c]=========] function"];
  const ATTRIBUTES = ["@native ", "@native\n  ", "@[native] ", "@[native]\n  ", "@native -- c\n  ", "@native @checked "];
  const define = (attribute: string, modifier: string) => `  ${attribute}${modifier} k(x: number)\n    return x\n  end`;
  const PLACES: [name: string, write: (definition: string) => string][] = [
    ["a function's body", (definition) => `function f()\n${definition}\n  return k(1)\nend\nscene start\n  Value {f()}.\nend\n`],
    ["a scene's body", (definition) => `scene start\n${definition}\n  Value {k(1)}.\nend\n`],
    ["a branch's body", (definition) => `scene start\n  -> b\n  branch b\n${definition}\n  Value {k(1)}.\n  end\nend\n`],
  ];

  test.each(PLACES)("in %s", async (_, write) => {
    for (const attribute of ATTRIBUTES) {
      const plain = shapeOf(write(define(attribute, "local function")));
      for (const modifier of MODIFIERS) {
        const text = write(define(attribute, modifier));
        expect(errorsOf(text), text).toEqual([]);
        expect(shapeOf(text), text).toBe(plain);
        const result = await compareEnginesFull(text);
        expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
      }
    }
  });

  test("the function is declared", (context) => {
    const [, write] = PLACES[1]!;
    expect(play(write(define("@native ", "local --[[c]] function")), context)).toEqual({ errors: [], output: "Value 1.\n" });
  });
});

describe("a comment of any level stays inside a dotted path (I-1613)", () => {
  const COMMENTS = ["--[[note]]", "--[==[note]==]", "--[=========[note]=========]", "--[============[ ]] note ]============]", "--[[note]] --[=========[x]=========]"];

  test("in a `define`'s body", async () => {
    const write = (comment: string) => `define filteredimage.a1 {\n  image = filteredimage ${comment} . missing\n}\n`;
    for (const comment of COMMENTS) {
      expect(shapeOf(write(comment)), comment).toBe(shapeOf(write("")));
      const result = await compareEnginesFull(write(comment));
      expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
    }
  });

  test("in a function's body", (context) => {
    const bodies = COMMENTS.flatMap((comment) => [`  return t ${comment} . k ${comment} .k`, `  return t ${comment} ["k"]${comment}.k`]);
    expectValid(bodies);
    for (const body of bodies) expect(shapeOf(functions([body])), body).toBe(shapeOf(functions([withoutComments(body)])));
    expect(play(story(bodies), context)).toEqual(shown(bodies.map(() => 7)));
  });
});

describe("the editors read the comments as a new parse does (I-4037)", () => {
  test.each([
    ["  if c and", " -- (c)then", "\n    b then\n    return 1\n  end\n  return 2"],
    ["  if pick", " --[[c]]\n{ 1 }", " then\n    return 1\n  end\n  return 2"],
    ["  local x = if (c)then", " --c", "\n1\nelse 2\n  return x"],
    ["  if c then\n    z = if a then 1 else 2", " -- and then", "\n  else\n    z = 5\n  end\n  return z"],
    ["  return (t)", '--[[c]]["k"]', ".k"],
    ["  return t", " --[=========[c]=========] .k", ".k"],
    ["  @native local", " --[[c]] ", "function k(x: number)\n    return x\n  end\n  return k(1)"],
  ])("typing after %j", (before, typed, after) => {
    const [head, tail] = [`${HEAD}function f(c)\n${before}`, `${after}\nend\nscene start\n  Got {f(true)}.\nend\n`];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    expect(editor.text).toBe(head + typed + tail);
    editor.replace(head.length, head.length + 2, "");
    expectParity(editor.registry, URI, editor.text, "the first two characters removed");
  });
});
