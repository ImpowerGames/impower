import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { loadOfficialLuauVm } from "../luau-conformance/officialLuauVm";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { parseSource } from "./grammarSnapshot";
import { expanded } from "./grammarSource";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { statementExtentProblems } from "./luauStatementExtents";
import { LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";
import { parseOfficialSyntax } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const luau = await loadOfficialLuauVm();

const LOCALS = "local b: any, c: any, x: any, y: any = true, false, 5, 7 local t: any = { 3, k = 4 } function t:m(a: any) return a or 6 end local g: any = function(a: any) return a end";
const inFunction = (body: string) => `function f(...)\n${body}\nend`;

function extentProblems(body: string): string[] {
  const text = inFunction(body);
  const { root, errors } = parseOfficialSyntax(text);
  expect(errors, `Luau accepts ${body}`).toBe(0);
  return [false, true].flatMap((luauFile) =>
    statementExtentProblems(parseSource(text, luauFile), text, { luau: text, root, from: 0, to: text.length, documentOffset: (at) => at }),
  );
}

const compileErrors = (text: string) => new LuauUnitCompile(text, NOT_SYNTAX_IN_STORY).cold.map((report) => report.text);

const expectExtents = (bodies: readonly string[]) => {
  for (const body of bodies) expect(extentProblems(body), body).toEqual([]);
};

async function expectSameScopes(text: string) {
  const { divergences } = await compareEnginesFull(text);
  expect(divergences.length, formatDivergences(text, divergences.slice(0, 5))).toBe(0);
}

const functions = (bodies: readonly string[]) => bodies.map((body, i) => `function f${i}(...)\n${LOCALS}\n${body}\nend\n`).join("");

function play(text: string, context: RecordingContext): { errors: string[]; output: string[] } {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  if (errorMessages.length > 0) return { errors: errorMessages, output: [] };
  return { errors: errorMessages, output: story.ContinueMaximally().trim().split("\n") };
}

function returnsAsLuau(bodies: readonly string[], context: RecordingContext) {
  const wanted = bodies.map((body) => {
    const run = luau(`local function f(...)\n${LOCALS}\n${body}\nend\nlocal r = table.pack(f(8, 9)) for i = 1, r.n do r[i] = tostring(r[i]) end return table.concat(r, " ")`);
    expect(run.error, body).toBeNull();
    return `${body} | ${run.returned.replace(/^"|"$/g, "")}`;
  });
  const join = "function join(...)\n  local r = table.pack(...)\n  for i = 1, r.n do r[i] = tostring(r[i]) end\n  return table.concat(r, \" \")\nend\n";
  const { errors, output } = play(`${join}${functions(bodies)}scene start\n${bodies.map((_, i) => `  {join(f${i}(8, 9))}`).join("\n")}\nend\n`, context);
  expect(errors).toEqual([]);
  expect(output.map((line, i) => `${bodies[i]} | ${line.trim()}`)).toEqual(wanted);
}

const IF = "if b then 2 else 3";

const TICKET_FORMS = [
  `return x ,${IF}`,
  `return x , ${IF}`,
  `return 1 , ${IF}`,
  `return g() , ${IF}`,
  `return x\n,${IF}`,
  `return x ,\n${IF}`,
  `return 1,\n${IF}`,
  `return 1,\n  ${IF}`,
  "return 1,\n  if c then 2 elseif not c then 5 else 3",
  "return 1,\n  x,\n  y",
  "return 1,\nx,\ny",
  "return if b then 1 else 2 , if c then 2 else 3",
  "return if b then 1 else 2 , --[[z]] if c then 2 else 3",
  "return if b then 1 else 2 --[[z]] , if c then 2 else 3",
  "return 5\n- 3, if c then 1 else 2",
  "return (t)\n.k, if c then 1 else 2",
  "return x, --[[a\n]] if c then 1 else 2",
  "return ... , y",
];
const TICKET_LISTS = [
  `x, y\n= 1, ${IF}`,
  `x, y = 1\n, ${IF}`,
  ...["5\n- 3", "5\n+ 3", "5\nand 3", "(t)\n.k", "(t) --[[a]]\n.k", "(t) -- a\n.k"].map((value) => `x, y = ${value}, if c then 1 else 2`),
  "x, y = 5 , if c then 1 else 2 if b then t.k = 9 end",
  "x, y = x , y--[[c]]- 1",
  "x, y = x, y --[[c]]> 1",
  "x, y = 1, g --[[c]] (2)",
  "x, y = 1, t:m '3'",
];
const DECLARED_LISTS = TICKET_LISTS.map((list) => `${list.replace(/^x, y/, "local p, q")}\nreturn p, q, t.k`);
const ASSIGNED_LISTS = TICKET_LISTS.map((list) => `${list}\nreturn x, y, t.k`);

describe("a value list goes on past the whitespace or the line break at its comma", () => {
  test("in every form of the ticket", () => {
    expectExtents([...TICKET_FORMS, ...DECLARED_LISTS, ...ASSIGNED_LISTS]);
    expect(compileErrors(`${functions([...TICKET_FORMS, ...DECLARED_LISTS, ...ASSIGNED_LISTS])}scene start\nend\n`)).toEqual([]);
  });

  test("with Luau's values", (context) => {
    const bodies = [...TICKET_FORMS, ...DECLARED_LISTS, ...ASSIGNED_LISTS];
    expectExtents(bodies);
    returnsAsLuau(bodies, context);
  });

  const COMMAS = [",", " , ", " --[[c]] , ", " , --[[c]] ", ",\n  ", " ,\n  ", "\n, ", "\n  ,", " -- c\n, ", ", -- it's =\n  ", ", -- (a)then\n  ", ",\n\n  -- c\n  ", " --[[c\n]] , ", ",--[[c\n]] "];
  const FIRST = ["1", "x", "g()", "g 'x' {}", "(t)", "'s'", "...", "{}", "x :: any", "not b", "function() end", "if b then 1 else 2", "5\n- 3", "t\n.k"];
  const LATER = [IF, "if b then if c then 1 else 2 else 3", "if (b)then(2)else(3)", "y", "t.k", "y--[[c]]- 1", "function() end", "g 'x' {}", "-1", "x\n+ 1"];

  test.each(["return ", "do return ", "local p, q = ", "local p, q\n= ", "x, y = ", "x, y\n= ", "local h = function(...) return "])("after %j", (head) => {
    const close = /^(do|local h)/.test(head) ? "\nend" : "";
    const tails = close || head === "return " ? [""] : ["", " x = 1", "\nif b then x = 1 end"];
    const bodies = FIRST.flatMap((first, i) => COMMAS.flatMap((comma, j) => LATER.filter((_, k) => (i + j + k) % 5 === 0).map((later, k) => `${head}${first}${comma}${later}${tails[(i + j + k) % tails.length]}${close}`)));
    expect(bodies.length).toBeGreaterThan(300);
    expectExtents(bodies);
  });

  test("over a third value on a line of its own", () => {
    expectExtents(["return 1\n, t.k,\n  x", "x, y = 1\n, t.k,\n  x", "x, y = 5\n- 3,\n  t.k,\n  if b then 1 else 2", "local p, q, r = 1\n, x, t[1], -- it's =\n  if b then 4 else 5"]);
  });

  test("and a comma among an assignment's targets keeps them", (context) => {
    returnsAsLuau(["x\n, y,\nt.k = 1, 2, 3\nreturn x, y, t.k", "x,\ny,\nt.k = 1, 2, 3\nreturn x, y, t.k", "x, y\n, c,\nb\n= 1, 2,\n3, 4\nreturn x, y, c, b"], context);
  });

  test("on an `&` line and on a story line", (context) => {
    const lines = ["& x, y = 1, IF", "& x, y = 1 , IF", "& x, y = 1 --[[c]] , --[[d]] IF", "x, y = 1 , IF", "& x, y = 1 , IF b = true", "& do x, y = 1 , IF end"];
    const text = `store x: any = 0\nstore y: any = 0\nstore b: any = true\nscene start\n${lines.map((line) => `  ${line.replace("IF", IF)}\n  Got {x} {y}.\n  & x, y = 0, 0`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: lines.map(() => "Got 1 2.") });
  });

  test("in an alternator's arm, where a string after a finished call is still the next value", (context) => {
    const arms: [string, string][] = [
      ["cycle | x, y = 1 , if true then 2 else 3 x + y | 0 end", "3"],
      ["cycle | local p, q = 1 , if true then 2 else 3 p + q | 0 end", "3"],
      ["cycle |\n    x, y = 1,\n      if true then 2 else 3\n    x + y\n  end", "3"],
      ['cycle | same(6) "A" | 0 end', "A"],
      ['cycle | x = same(6) "You rolled {x}." | 0 end', "You rolled 6."],
      ['cycle | local p = same(6) "Six" | 0 end', "Six"],
      ['cycle | local p = 2 "two" | 0 end', "two"],
      ["match 1 | 1 => x = same(6) 'One' | other => 'No' end", "One"],
      ['cycle |\n    x = same(6) "You rolled {x}."\n  | 0 end', "You rolled 6."],
      ['cycle |\n    local p = same(6) "Six"\n  | 0 end', "Six"],
      ["match 1 | 1 =>\n    x = same(6) 'One'\n  | other => 'No' end", "One"],
      ["cycle |\n    local n = 0 repeat n = n + 1 until n == same(2) 'done'\n  | 0 end", "done"],
      ["cycle | do x = (function() return type end)() 'a' end x | 0 end", "string"],
      ["cycle | x = if true then 1 else same(7) 'You' | 0 end", "You"],
      ["cycle | local p = if true then 1 elseif false then 2 else same(7) 'You' | 0 end", "You"],
      ["cycle |\n    local p, q = 1,\n      if true then same(6) else same(7) 'You'\n  | 0 end", "You"],
      ["cycle |\n    x =\n      if true then same(6) else same(7) 'You'\n  | 0 end", "You"],
      ["cycle |\n    x = if true\n      then same(1)\n      else same(2) 'You'\n  | 0 end", "You"],
      ["cycle | local n = 0 repeat n = n + 1 until n == if true then 2 else same(3) 'done' | 0 end", "done"],
    ];
    const text = `store x: any = 0\nstore y: any = 0\nfunction same(a)\n  return a\nend\n${arms.map(([arm], i) => `function f${i}()\n  return ${arm}\nend\n`).join("")}scene start\n${arms.map((_, i) => `  Got {f${i}()}`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: arms.map(([, value]) => `Got ${value}`) });
  });

  test("in an arm of an `&` line", (context) => {
    const arms = ["x = same(6) 'You'", "local p = same(6) 'You'", "x, y = 1, --[[c]] if true then same(6) else same(7) 'You'", "local p, q = 1, --[[c]] if true then same(6) else same(7) 'You'"];
    const text = `store x: any = 0\nstore y: any = 0\nfunction same(a)\n  return a\nend\nscene start\n${arms.map((arm, i) => `  & local r${i} = cycle | ${arm} | 0 end\n  Got {r${i}}.`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: arms.map(() => "Got You.") });
  });

  test("while a comma after a definition's field separates it from the next", () => {
    const text = 'define settings {\n  name = "Orion",\n  size = 10,\n  mood = 2,\n  hue = "teal"\n}\nscene start\nend\n';
    expect(compileErrors(text)).toEqual([]);
    const names: string[] = [];
    parseSource(text).iterate({ enter: ({ name }) => void names.push(name) });
    expect(names).not.toContain("LuauCommaLineBreak");
    expect(names.filter((name) => name === "LuauPropertyDefinition")).toHaveLength(4);
  });

  test("the same in both engines", async () => {
    await expectSameScopes(`${functions([...TICKET_FORMS, ...DECLARED_LISTS, ...ASSIGNED_LISTS, `return x${COMMAS.map((comma, i) => `${comma}${LATER[i % LATER.length]}`).join("")}`])}scene start\n  & x, y = 1 , ${IF}\nend\n`);
  });
});

test("an edit gives the tree and the annotations of a cold parse", () => {
  const body = "return x , if b then 2 else 3 -- it's then\nend\nfunction g()\n  local p, q = f 'x' {} --[[c]] , f(1) (2)\n  , if p then 2 else 3\n  return cycle |\n    p = f(6) 'six'\n  | 0 end";
  const text = `${inFunction(body)}\nscene start\n  & x = 1 , if true then 2 else 3\n  Got {g()}.\nend\n`;
  const editor = new Editor(openRegistry(URI, text), URI, text);
  for (const match of text.matchAll(/,|then|'x'|\{\}|\(2\)|--|\| 0|=/g)) {
    const end = match.index + match[0].length;
    editor.replace(match.index, end, "");
    expectParity(editor.registry, URI, editor.text, `without ${match[0]} at ${match.index}`);
    editor.replace(match.index, match.index, match[0]);
    expectParity(editor.registry, URI, text, `with ${match[0]} at ${match.index} again`);
  }
});

describe("a comment's text is never read as the code word it ends in (I-4791)", () => {
  const TEXTS = ["it is then", "it's then", 'the "yes" then', "`x` then", "t[1] then", "a {b} then", "a > b then", "a * b then", "(c)then", "'x'then", "(c)else", "it's (c)elseif", "a =", "it's =", "a <= b =", "t[1] =", "{b} =", "a * b ="];
  const IN_BLOCK = [
    "x = if c then 1 else 2 -- TEXT",
    "x = if c then(1)else(2)-- TEXT",
    "x = 0 + if c then 1 elseif y then 4 else 2 -- TEXT",
    "local z = if c then 1 else 2 -- TEXT\n    x = z",
    "x = if c -- TEXT\n      then -- TEXT\n      1 -- TEXT\n      else -- TEXT\n      2 -- TEXT",
    "x = if (c)then-- TEXT\n      (1)else-- TEXT\n      2 -- TEXT",
    "x = -- TEXT\n    if c then 1 else 2 -- TEXT",
    "x = -- TEXT\n    1 -- TEXT",
    "x = 1 :: any -- TEXT",
  ];
  const BEFORE_IF = ["x = 1 + 2", "x = c and 1", "x = 1", "x = #{ 1 }", "x = 1 .. 'a'", "x = 1 == 1", "x = not c", "x = 1 :: any", "x, y = 1, 2 * 3", "local z = 1 + 2", "local z = function() end", "x = (1)"];

  const block = (line: string) => `if c then\n    ${line}\n  else\n    y = 9\n  end\n  return x, y`;
  const statement = (line: string) => `${line}\n  if c then y = 9 end\n  return x, y`;
  const written = (text: string) => [...IN_BLOCK.map((line) => block(line.replaceAll("TEXT", () => text))), ...BEFORE_IF.map((line) => statement(`${line} -- ${text}`))];

  test.each(TEXTS)("-- %s", async (text) => {
    expectExtents(written(text));
    expect(compileErrors(`${functions(written(text))}scene start\nend\n`)).toEqual([]);
    await expectSameScopes(functions(written(text)));
  });

  test("and the code after it runs", (context) => {
    const bodies = TEXTS.flatMap((text, i) => written(text).filter((_, j) => (i + j) % 4 === 0));
    expectExtents(bodies);
    returnsAsLuau(bodies.flatMap((body) => [body, `c = true\n${body}`]), context);
  });

  test("and a `--` in a string is no comment", () => {
    const body = "local s = `--{if (c)then\n1\nelse 2}`\nreturn s";
    expectExtents([body, "local s = '--' .. if (c)then\n1\nelse 2"]);
    expect(compileErrors(`${functions([body])}scene start\nend\n`)).toEqual([]);
  });
});

describe("a value ends only where Luau's call ends (I-5008)", () => {
  const CALLEES = ["g", "t.k", "t[1]", "(g)", "g()", "t:m()", "t:m 'x'", "(b or c)"];
  const ARGUMENTS = ["(1)", "'s'", '"s"', "[[s]]", "[=[s]=]", "{}", "{ 1 }", "(x, y)", ".k", "[1]", ":m()", ":m 's'"];
  const GAPS = [" ", "  ", " --[[c]] ", "--[[c]]"];
  const CHAINS = CALLEES.flatMap((callee, i) => ARGUMENTS.flatMap((first, j) => ARGUMENTS.map((second, k) => `${callee}${GAPS[(i + j) % GAPS.length]}${first}${GAPS[(j + k) % GAPS.length]}${second}`)));

  test.each([
    "local a = V",
    "local a, r = 1, V",
    "x = V",
    "x, y = V , V",
    "return V , 1",
    "do return V end",
    "local a = V x = 1",
    "local a = V if b then x = 1 end",
    "x = V y = V",
    "x = -V + 1",
    "x = if V then V else V",
    "if V then x = 1 end",
    "while V do x = 1 end",
    "repeat x = 1 until V",
    "g(V, V)",
  ])("in %s", (place) => {
    expectExtents(CHAINS.map((chain) => place.replaceAll("V", () => chain)));
  });

  test("with a `|` or a `=>` that is no arm's mark before it on the line", () => {
    expectExtents([
      "local a: string | number = g 'x' {}",
      "x = (1 :: number | string) and g 'x' {}",
      "return 'x | y', g 'x' {}",
      "return 'x => y', g 'x' {}",
      "return --[[ | ]] g 'x' {}",
      "local a: string | number = g(1) (2)",
    ]);
  });

  test("and a `(` after a value that no call made begins the next statement", () => {
    expectExtents(["local a = 's' (g)()", "local a = 's' --[[c]] (g)()", "local a = {} (g)()", "local a = b and 's' (g)()", "local a = 1 .. 's' (g)()", "local p, a = 's', 't' (g)()"]);
  });

  test.each(["return", "and", "or", "not", "if", "then", "elseif", "else", "while", "until", "in"])("and a string or a table right after `%s` is no argument", (word) => {
    const argumentBehind = new RegExp(expanded("{{AFTER_LUAU_CALLED_ARGUMENT}}"), "uy");
    const isArgument = (text: string) => {
      argumentBehind.lastIndex = text.length;
      return argumentBehind.test(`${text}(g)()`);
    };
    for (const value of ["'s'", '"s"', "`s`", "[[s]]", "{}"]) for (const space of ["", " ", " --[[c]] "]) {
      expect(isArgument(`x ${word}${space}${value} `), `${word}${space}${value}`).toBe(false);
      expect(isArgument(`x ${word} g${space}${value} `), `${word} g${space}${value}`).toBe(true);
      expect(isArgument(`x = my_${word}${space}${value} `), `my_${word}${space}${value}`).toBe(true);
    }
  });

  test("and a comment that spans lines after such a value is read as on any other value", () => {
    const kinds = (text: string) => {
      const names: string[] = [];
      parseSource(inFunction(text)).iterate({ enter: ({ name }) => void (/CallableValueTrailing|callableValueTrailing/.test(name) && !/_/.test(name) && names.push(name)) });
      return names;
    };
    for (const value of ["'s'", "{}"]) {
      for (const before of ["local a = b and", "local a = not", "x ="]) expect(kinds(`${before} ${value} --[[c\n]] (g)()`), before).toEqual(["LuauUncallableValueTrailingBlockComment"]);
      expect(kinds(`local a = g ${value} --[[c\n]] (2)`)).toEqual(["LuauCallableValueTrailingBlockComment"]);
    }
  });

  test("and a declared name before a comment and a `(` is still the declaration's target", () => {
    const targets = (text: string) => {
      const found: string[] = [];
      const source = inFunction(text);
      parseSource(source).iterate({ enter: (node) => void (node.name === "LuauVariableAssignment" && found.push(source.slice(node.from, node.to).split(/[ =]/)[0]!)) });
      return found;
    };
    expect(targets("local a = 1 local d --[[c]] (g)()")).toEqual(["a", "d"]);
    expect(targets("local a --[[x = 1]] (g)()")).toEqual(["a"]);
    expect(targets("local a, d = 1, g --[[c]] (2)")).toEqual(["a", "d"]);
  });

  test("with Luau's values", (context) => {
    returnsAsLuau(
      ["local p = (function(a) return function(d) return type(a), type(d) end end) 'x' {}", "local p, q = (g) (3) , (g) 'q'", "local p, q = t :m (2), t:m '3'", "local p, q = (t) .k , (t) [1]", "local p, q = t.m (t, 1) , g { 4 } [1]"].map((line) => `${line}\nreturn ${line.includes("p, q") ? "p, q" : "p"}`),
      context,
    );
  });

  test("the same in both engines", async () => {
    await expectSameScopes(functions(CHAINS.filter((_, i) => i % 5 === 0).map((chain) => `local a, r = ${chain} , ${chain}`)));
  });
});
