import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { dumpTree, stripAnsi } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const WORDS = ["match", "plural", "queue", "cycle", "chain", "shuffle"] as const;
const NAMES = ["alpha", ...WORDS] as const;

const spell = (text: string, name: string) => text.replaceAll("WORD", name);
const tree = (text: string) => stripAnsi(dumpTree(text));

const files = (text: string) => ({
  files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
});

function errorsFrom(compiler: SparkdownCompiler): string[] {
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === DiagnosticSeverity.Error)
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : (d.message as { value: string }).value;
      return `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${message}`;
    })
    .sort();
}

function errorsOf(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure(files(text) as never);
  return errorsFrom(compiler);
}

function play(text: string, context: RecordingContext) {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: story.ContinueMaximally() };
}

const HEAD = `store s = 0
function WORD(a)
  if a == "f" then return function(b) return b end end
  if a == "t" then return { name = 3, get = function(self, b) return b end } end
  if type(a) == "string" then return #a end
  if type(a) == "table" then return a.n end
  if type(a) == "function" then return a() end
  return a
end
`;

type Place = [name: string, write: (call: string) => string, value: number, shown?: string];

const functions = (places: Place[], call: string) =>
  `${HEAD}${places.map(([, write], i) => `function f${i}()\n  local s = 0\n${write(call)}\n  return s\nend\n`).join("")}scene start\n${places.map(([name], i) => `  ${name} gives {f${i}()}.`).join("\n")}\nend\n`;
const scenes = (places: Place[], call: string) =>
  `${HEAD}scene start\n${places.map(([name, write]) => `${write(call)}\n  ${name} gives {s}.\n  & s = 0`).join("\n")}\nend\n`;
const shown = (places: Place[]) => places.map(([name, , value, text = ""]) => `${text}${name} gives ${value}.\n`).join("");

const CALLS = ["WORD(3)", 'WORD"abc"', "WORD{ n = 3 }", "WORD (3)", "WORD[[abc]]"];

const FUNCTION_HEADERS: Place[] = [
  ["An if", (c) => `  if ${c} then\n    s = 1\n  end`, 1],
  ["A one-line if", (c) => `  if ${c} then s = 1 else s = 2 end`, 1],
  ["An elseif", (c) => `  if s == 1 then\n    s = 2\n  elseif ${c} then\n    s = 3\n  end`, 3],
  ["A while", (c) => `  while s < ${c} do\n    s += 1\n  end`, 3],
  ["A for in", (c) => `  for i, v in {${c}, ${c}} do\n    s += v\n  end`, 6],
  ["A for in of an iterator", (c) => `  for i, v in next, { 4 }, ${c} and nil do\n    s += v\n  end`, 4],
  ["A numeric for", (c) => `  for i = 1, ${c} do\n    s += i\n  end`, 6],
  ["The step of a for", (c) => `  for i = 1, 7, ${c} do\n    s += i\n  end`, 12],
  ["A one-line for", (c) => `  for i = 1, ${c} do\n    s += i\n  end`, 6],
  ["A loop with a break and a continue", (c) => `  for i = 1, 3 + ${c} do\n    if i == 2 then continue end\n    if i == 5 then break end\n    s += i\n  end`, 8],
  ["A while with a break", (c) => `  while ${c} do\n    s += 1\n    if s == 2 then break end\n  end`, 2],
  ["A keyword on its own line", (c) => `  if ${c}\n  then\n    s = 1\n  end\n  while s < ${c}\n  do\n    s += 1\n  end`, 3],
  ["A header over two lines", (c) => `  if s == 0 and\n    ${c} then\n    s = 1\n  end\n  for i = 1,\n    ${c} do\n    s += i\n  end`, 7],
  ["A comment before the keyword", (c) => `  if ${c} --[[c]] then\n    s = 1\n  end\n  for i = 1, ${c} --[[c]] do\n    s += i\n  end`, 7],
  ["A keyword that touches the call", (c) => `  if ${c}then s = 1 end\n  for i = 1, ${c}do s += i end`, 7],
  ["An if expression", (c) => `  s = if ${c} then ${c} else 2`, 3],
  ["An arm", (c) => `  match s | 0 => for i = 1, ${c} do s += i end end`, 6],
  ["Keyed arm lines", (c) => `  match s\n    | 0 =>\n      while s < ${c} do\n        s += 1\n      end\n    | 1 => s = 9\n  end`, 3],
];

const SCENE_HEADERS: Place[] = [
  ["An if", (c) => `  if ${c} then\n    Hi.\n  end`, 0, "Hi.\n"],
  ["An elseif", (c) => `  if s == 1 then\n    Hi.\n  elseif ${c} then\n    Ho.\n  end`, 0, "Ho.\n"],
  ["A while", (c) => `  while s < ${c} do\n    Hi.\n    & s += 1\n  end`, 3, "Hi.\nHi.\nHi.\n"],
  ["A for in", (c) => `  for i, v in {${c}} do\n    Hi {v}.\n  end`, 0, "Hi 3.\n"],
  ["A numeric for with a continue and a break", (c) => `  for i = 1, ${c} do\n    if i == 1 then\n      continue\n    end\n    Hi {i}.\n    break\n  end`, 0, "Hi 2.\n"],
  ["A code line with an if", (c) => `  & if ${c} then s = 1 end`, 1],
  ["A code line with a while", (c) => `  & while s < ${c} do s += 1 end`, 3],
  ["A code line with a for", (c) => `  & for i = 1, ${c} do s += i end`, 6],
  ["An arm with a code line", (c) => `  cycle\n  | & for i = 1, ${c} do s += i end\n  | Other.\n  end`, 6],
  ["Arm lines", (c) => `  cycle\n  |\n    if ${c} then\n      Hi.\n    end\n    for i = 1, ${c} do\n      Ho {i}.\n    end\n  | Other.\n  end`, 0, "Hi.\nHo 1.\nHo 2.\nHo 3.\n"],
  ["A keyed arm", (c) => `  match s\n  | 0 => & if ${c} then s = 4 end\n  end`, 4],
  ["A block with a code line", (c) => `  if s == 0 then\n    & for i = 1, ${c} do s += i end\n  end`, 6],
  ["A one-line block", (c) => `  if s == 0 then\n    & if ${c} then s = 1 end\n  end`, 1],
];

const FOLLOWED: Place[] = [
  ["A while", (c) => `  local v = ${c} while s < v do s += 1 end`, 3],
  ["A for", (c) => `  ${c} for i = 1, 3 do s += i end`, 6],
  ["A repeat", (c) => `  s = ${c} repeat s += 1 until s > 4`, 5],
  ["A do block", (c) => `  local v = ${c} do s = v end`, 3],
  ["A local", (c) => `  ${c} local v = 4 s = v`, 4],
  ["A return", (c) => `  do ${c} return 5 end`, 5],
  ["A break", (c) => `  for i = 1, 3 do s += i ${c} break end`, 1],
  ["A while that touches the call", (c) => `  ${c}while s < 3 do s += 1 end`, 3],
  ["A while after a declaration and a comment", (c) => `  local v = ${c} --[[c]] while s < v do s += 1 end`, 3],
];

const FOLLOWED_BY_NAMES: Place[] = [
  ["An assignment", (c) => `  ${c} s = 4`, 4],
  ["An assignment to two names", (c) => `  local t local v = ${c} s, t = v, 1`, 3],
  ["An assignment in an arm", (c) => `  match s | 0 => ${c} s = 4 | other => s = 9 end`, 4],
  ["An assignment after a declaration in an arm", (c) => `  queue | local v = ${c} s += v | s = 9 end`, 3],
  ["A field's assignment in arm lines", (c) => `  local t = {}\n  match s\n    | 0 =>\n      ${c} t.x = 4\n      s = t.x\n    | other => s = 9\n  end`, 4],
  ["Declarations in an arm", (c) => `  match s | 0 => ${c} type T = number ${c} const v = 4 ${c} const function g() return v end ${c} @native local function h() return g() end s = h() | other => s = 9 end`, 4],
  ["A call in an arm", (c) => `  local function set(v) s = v end\n  match s | 0 => ${c} set(5) end`, 5],
  ["A call with types in an arm", (c) => `  local function set(v) s = v end\n  match s | 0 => ${c} set<<number>>(5) end`, 5],
  ["A call with a string in an arm", (c) => `  local function set(v) s = #v end\n  match s | 0 => ${c} --[[c]] set"abcd" end`, 4],
];

const FOLLOWED_BY_IF: Place[] = [
  ["An if", (c) => `  ${c} if s == 0 then s = 3 end`, 3],
  ["An if after a declaration", (c) => `  local v = ${c} if v then s = v end`, 3],
  ["An if with an else", (c) => `  ${c} if s == 1 then s = 2 else s = 4 end`, 4],
  ["An if that touches the call", (c) => `  ${c}if s == 0 then s = 3 end`, 3],
  ["An if after a comment", (c) => `  ${c} --[[c]] if s == 0 then s = 3 end`, 3],
  ["An if after a declaration and comments", (c) => `  local v = ${c}--[[c]] --[=[ d ]=] if v then s = v end`, 3],
  ["An if after an index that ends in two brackets", (c) => `  local k = { "name" } local v = ${c} and WORD("t")[k[1]] if v then s = v end`, 3],
  ["An if after comments that hold brackets", (c) => `  local k = { 3 } s = ${c} + k[1] --[[ a[1] ]] --[=[ b]]c ]=] if s == 6 then s = 3 end`, 3],
  ["An if after a long string that holds one bracket", () => `  local v = WORD[[a]b]] if v then s = v end`, 3],
  ["An if after a long string that holds brackets", () => `  WORD[=[ a]]b ]=] if s == 0 then s = 3 end`, 3],
  ["A named function", (c) => `  ${c} function g() return 3 end s = g()`, 3],
];

const FOLLOWED_BY_CONTINUE: Place[] = [
  ["A continue", (c) => `  for i = 1, 3 do if i == 2 then ${c} continue end s += i end`, 4],
  ["A continue on its own lines", (c) => `  for i = 1, 3 do\n    if i == 2 then\n      ${c} continue\n    end\n    s += i\n  end`, 4],
  ["A continue after a comment", (c) => `  for i = 1, 3 do if i == 2 then ${c} --[[c]] continue end s += i end`, 4],
  ["A continue after a declaration", (c) => `  for i = 1, 3 do if i == 2 then local v = ${c} continue end s += i end`, 4],
  ["A continue in an arm", (c) => `  for i = 1, 3 do match i | 2 => ${c} continue | other => s += i end end`, 4],
  ["A variable named continue", (c) => `  local continue = 1 ${c} continue = 5 s = continue`, 5],
  ["A variable named continue in an arm", (c) => `  local continue = 1\n  match s | 0 => ${c} continue = 5 s = continue | other => s = 9 end`, 5],
  ["A function named continue", (c) => `  local function continue(v) s = v end\n  ${c} continue(2)`, 2],
  ["A function named continue in an arm", (c) => `  local function continue(v) s = v end\n  match s | 0 => ${c} continue(2) | other => s = 9 end`, 2],
  ["A field of continue in an arm", (c) => `  local continue = {}\n  match s | 0 => ${c} continue.x = 5 s = continue.x | other => s = 9 end`, 5],
];

const VALUE_ENDS: Place[] = [
  ":: number?",
  ":: number? --[[c]]",
  ":: Box<number>",
  ":: Box<number> --[[c]] --[=[ d]]e ]=]",
  ":: Box< number > --[[c]] --[=[ d ]=]",
  "or @/a / --[[c]] --[=[ d ]=]",
  "or @/a\\/b/ --[[c]]",
  "or @/\"/ --[[c]]",
  "+ s --[[ > ]] --[[c]]",
  ":: Box<Box<Box<Box<number>>>> --[[c]] --[=[ d ]=]",
  ":: (number) | Box<number> --[[c]] --[=[ d ]=]",
  ":: () -> number",
  ":: 'a' | nil",
  "or ...",
  "or ... --[[c]]",
  "or @/a/",
  "+ 1. - 1",
  "+ 1_.",
  "+ 0x0",
  "- #''",
  "and 3 or `{s}`",
].map((end, i) => [`Value end ${i}`, (c) => `  local v = ${c} ${end} if v then s = 3 end`, 3]);

const FOLLOWED_IN_SCENES: Place[] = [
  ["An index in a header on a code line", (c) => `  & if WORD[[t]]["name"] == ${c} then s = 2 end`, 2],
  ["An index in a story header", (c) => `  if WORD"t"["name"] and WORD{ n = { 1 } }[1] then\n    & s = ${c}\n  end`, 3],
  ["A while on a code line", (c) => `  & local v = ${c} while s < v do s += 1 end`, 3],
  ["An if on a code line", (c) => `  & ${c} if s == 0 then s = 4 end`, 4],
  ["A continue on a code line", (c) => `  & for i = 1, 3 do if i == 2 then ${c} continue end s += i end`, 4],
  ["A block in an arm", (c) => `  cycle\n  | & ${c} do s = 4 end\n  | Other.\n  end`, 4],
];

const CONTINUED: Place[] = [
  'WORD("f")(2)',
  'WORD"f"{ 2 }',
  'WORD("t").name',
  'WORD("t")["name"]',
  'WORD("t"):get(2)',
  "WORD(2) == 2",
  "2 == WORD(2)",
  "not WORD(false)",
  "WORD(1) and WORD(2)",
  "s == 9 or WORD(1)",
  "(WORD(1))",
  "WORD(WORD(1))",
  'WORD[[t]]["name"]',
  'WORD"t"["name"]',
  "WORD[=[a]]b]=] == 4",
  "WORD(function() if true then return 1 end end)",
  "WORD(if s == 9 then false else 2)",
].map((condition, i) => [`Condition ${i}`, () => `  if ${condition} then s += 1 end\n  while ${condition} do\n    s += 1\n    if s > 2 then break end\n  end`, 3]);

const LINE_STARTS: Place[] = [
  ["A value before a block", () => "  local v =\n  WORD do\n    s = 4\n  end", 4],
  ["A value before a call and a block", () => "  local v =\n  WORD type(1) do\n    s = 4\n  end", 4],
  ["The last name of a condition", () => "  if s == 0 and\n  WORD then\n    s = 4\n  end", 4],
  ["A name before an operator", () => "  if s == 0 and\n  WORD and s then\n    s = 4\n  end", 4],
  ["The last call of a while", (c) => `  while s < 3 and\n  ${c} do\n    s += 1\n  end`, 3],
  ["The last call of an if", (c) => `  if s == 0 and\n  ${c} then\n    s = 4\n  end`, 4],
];

const GROUPS: [name: string, source: (call: string) => string, output: string, calls: string[]][] = [
  ["in a function's headers", (c) => functions(FUNCTION_HEADERS, c), shown(FUNCTION_HEADERS), CALLS],
  ["in a scene's headers", (c) => scenes(SCENE_HEADERS, c), shown(SCENE_HEADERS), CALLS],
  ["before a statement on its line", (c) => functions(FOLLOWED, c), shown(FOLLOWED), CALLS],
  ["before a statement that begins with a name", (c) => functions(FOLLOWED_BY_NAMES, c), shown(FOLLOWED_BY_NAMES), CALLS],
  ["before a `continue`, or a name spelled so", (c) => functions(FOLLOWED_BY_CONTINUE, c), shown(FOLLOWED_BY_CONTINUE), CALLS],
  ["before an `if` statement on its line", (c) => functions(FOLLOWED_BY_IF, c), shown(FOLLOWED_BY_IF), CALLS],
  ["before an `if` statement, after a value that ends in a mark", (c) => `type Box<T> = T\n${functions(VALUE_ENDS, c).replaceAll("()\n  local s", "(...)\n  local s")}`, shown(VALUE_ENDS), CALLS],
  ["before a statement on a scene's code line", (c) => scenes(FOLLOWED_IN_SCENES, c), shown(FOLLOWED_IN_SCENES), CALLS],
  ["when its value goes on in a header", (c) => functions(CONTINUED, c), shown(CONTINUED), CALLS.slice(0, 1)],
  ["at the start of a line inside a statement", (c) => functions(LINE_STARTS, c), shown(LINE_STARTS), CALLS],
];

describe.each(NAMES)("`%s` is called (I-4019)", (word) => {
  test.for(GROUPS)("%s", ([, source, output, calls], context) => {
    for (const call of calls) expect(errorsOf(spell(source(call), word)), call).toEqual([]);
    expect(play(spell(source("WORD(3)"), word), context)).toEqual({ errors: [], output });
  });

  test("on a root function's own line", (context) => {
    const text = `${HEAD}function f() for i = 1, WORD(3) do s += i end while s < WORD"abcdefgh" do s += 1 end if WORD{ n = 1 } then s += 1 end return s end\nscene start\n  Value {f()}.\nend\n`;
    expect(play(spell(text, word), context)).toEqual({ errors: [], output: "Value 9.\n" });
  });
});

const CONDITIONAL_ARMS = [
  "WORD(s) | 0 => true | 1 => false end",
  "WORD g(s) | 0 => true | 1 => false end",
  'WORD "a" | "a" => true | "b" => false end',
  "WORD { 1 } | 0 => false | other => true end",
  "WORD (if s == 0 then 1 else 2) | 1 => true | 2 => false end",
  "WORD g(function() if true then return 1 end end) | 0 => false | other => true end",
];
const SEQUENTIAL_ARMS = ["WORD | true | true end", "WORD | g(1) | g(1) end", "WORD | s == 0 | s == 0 end"];

const ARMS = /(?:LuauAlternatorArms|LuauKeylessAlternatorArms|LuauSparkdownExplicitAlternatorArms|LuauSparkdownExplicitKeylessAlternatorArms) \[/g;

describe("arms after the word still make an alternator (I-4019)", () => {
  test.for(WORDS)("`%s` in a header", (word, context) => {
    const forms = word === "match" ? CONDITIONAL_ARMS : word === "plural" ? CONDITIONAL_ARMS.filter((form) => !/"a"|{|function/.test(form)) : SEQUENTIAL_ARMS;
    const text = spell(
      `store s = 0\nfunction g(a) return a end\n${forms.map((form, i) => `function f${i}()\n  if ${form} then return ${i} end\n  return "none"\nend\nfunction h${i}()\n  while (${form}) do return ${i} end\n  return "none"\nend\n`).join("")}scene start\n${forms.map((form, i) => `  Value {f${i}()} {h${i}()}.\n  if ${form} then\n    Hi.\n  end`).join("\n")}\nend\n`,
      word,
    );
    expect(tree(text).match(ARMS)).toHaveLength(3 * forms.length);
    expect(play(text, context)).toEqual({ errors: [], output: forms.map((_, i) => `Value ${i} ${i}.\nHi.\n`).join("") });
  });

  test("an `if` right after the word or an operator is the value matched", (context) => {
    const heads = ["if s == 0 then 1 else 2", "--[[c]] if s == 0 then 1 else 2", "1 * --[[ a[1] ]] if s == 0 then 1 else 2", "1 * --[[c]] --[=[ d[1] ]=] if s == 0 then 1 else 2", "1 / --[[c]] --[=[ d ]=] if s == 0 then 1 else 2", "--[[\n  c ]] if s == 0 then 1 else 2", "1 * if s == 0 then 1 else 2", "(if s == 0 then 1 else 2)", "WORD(1)"];
    const text = spell(`store s = 0\nfunction WORD(a) return a end\n${heads.map((head, i) => `function f${i}()\n  match ${head}\n    | 1 => return 5\n    | 2 => return 6\n  end\nend\n`).join("")}scene start\n${heads.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`, "cycle");
    expect(play(text, context)).toEqual({ errors: [], output: heads.map(() => "Value 5.\n").join("") });
  });

  test("an operator keeps its operand after two comments, whatever stands before it on the line", (context) => {
    const operators = ["+", "-", "*", "/", "//", "%", "^", "..", "==", "~=", "<", "<=", ">", ">=", "and", "or"];
    const lefts = ["3", "(s :: number)", '(#"::" + 1)', '(#"@" + 4)', "(@/a/ and 4)"];
    const operands = ["if s == 0 then 1 else 2", "g(1)"];
    const heads = operators.flatMap((operator) => lefts.flatMap((left) => operands.map((operand) => `${left} ${operator} --[[c]] --[=[ d ]=] ${operand}`)));
    const text = `store s = 0\nfunction g(a) return a end\n${heads.map((head, i) => `function f${i}()\n  match ${head}\n    | none => return 5\n    | other => return 6\n  end\nend\n`).join("")}scene start\n${heads.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(tree(text).match(ARMS)).toHaveLength(heads.length);
    expect(play(text, context)).toEqual({ errors: [], output: heads.map(() => "Value 6.\n").join("") });
  });

  test("a value still to come after a comment is the head's, whatever the text around it looks like", (context) => {
    const heads: [string, number][] = [
      ['#":: a<b" > --[[c]] --[=[ d ]=] if s == 0 then 1 else 2', 6],
      ['#":: a<b" > --[[c]] --[=[ d ]=] g(1)', 6],
      ["4 --[[ :: a<b ]] > --[[c]] --[=[ d ]=] if s == 0 then 1 else 2", 6],
      ["4 --[[ @/a ]] / --[[c]] if s == 0 then 1 else 2", 6],
      ["4 --[[ @/a ]] / --[[c]] --[=[ d ]=] g(1)", 6],
      ["s :: Box<number> --[[c]] + --[[d]] --[[e]] if s == 0 then 1 else 2", 5],
      ["not --[[ > ]] --[[\n c ]] g(1)", 6],
      ["1 * --[[c]] --[[\n t[1] ]] --[[d]] if s == 0 then 1 else 2", 5],
      ["--[[\n t[1] ]] if s == 0 then 1 else 2", 5],
      ["--[[c]] --[==[\n [=[ ]==] g(1)", 5],
      ["t . --[[c]] g(1)", 5],
      ["t . --[[ > ]] --[[ :: ]] g(1)", 5],
      ["t_1. --[[c]] g(1)", 5],
      ["_. --[[c]] g(1)", 5],
      ["s + 1 :: --[[c]] --[[d]] typeof(s)", 5],
    ];
    const text = `store s = 0\ntype Box<T> = T\nfunction g(a) return a end\n${heads.map(([head], i) => `function f${i}()\n  local t = { g = g }\n  local t_1, _ = t, t\n  match ${head}\n    | 1 => return 5\n    | other => return 6\n  end\nend\n`).join("")}scene start\n${heads.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(tree(text).match(ARMS)).toHaveLength(heads.length);
    expect(play(text, context)).toEqual({ errors: [], output: heads.map(([, value]) => `Value ${value}.\n`).join("") });
  });

  test("a member's name is read on the line after a comment and its dot", (context) => {
    const values = ["(t)--[[c]].\n k", "(t)--[[c]]. -- c\n k", "(t)--[[c]]. --[[ c\n ]] k", "t --[[ c\n ]].\n k", "t --[[ c\n ]]. -- c\n k", "g(t) --[[ c\n ]]. --[[ c\n ]] k", "t --[[c]] --[[ c\n ]].\n k", '(t)--[[c]]["sub"].\n k', 'queue[[x]]["sub"].\n k', 'match{ 1 }["sub"].\n k', "queue[[x]].sub.\n k", "t --[[c]].k", "t --[[ c\n ]].k"];
    const text = `store t = { k = 3, sub = { k = 3 } }\nfunction g(a) return a end\nfunction queue(a) return t end\nfunction match(a) return t end\n${values.map((value, i) => `function f${i}()\n  return ${value}\nend\n`).join("")}scene start\n${values.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(play(text, context)).toEqual({ errors: [], output: values.map(() => "Value 3.\n").join("") });
  });

  test.each(WORDS)("a value in an index that a comment parts from the name `%s` begins no statement", (word) => {
    for (const value of ["if a then 1 else 2", "continue"]) {
      const text = spell(`function f(a, continue)\n  local WORD = { function() end, function() end }\n  WORD --[[c]] [${value}]()\nend\nscene start\n  & f(true, 1)\n  Hi.\nend\n`, word);
      expect(errorsOf(text)).toEqual([]);
      expect(tree(text)).not.toMatch(/(?:LuauIfBlock|LuauContinueStatement)/);
    }
  });

  test("a comment after a value operator leaves the operand with it", (context) => {
    const operands = ["if s == 0 then 2 else 3", "g(2)", "--[=[ d ]=] if s == 0 then 2 else 3", "--[=[ d ]=] g(2)", "--[=[ d\n ]=] --[[e]] if s == 0 then 2 else 3"];
    const text = `store s = 0\nfunction g(a) return a end\n${operands.map((operand, i) => `function f${i}()\n  local v = 3 - --[[c]] ${operand}\n  match s\n    | 0 =>\n      v += 1 * --[[c]] ${operand}\n    | other => v = 9\n  end\n  return v\nend\n`).join("")}scene start\n${operands.filter((operand) => !operand.includes("\n")).map((operand) => `  Shown {3 - --[[c]] ${operand}}.\n  & s = 5 - --[[c]] ${operand}\n  Set {s}.\n  & s = 0`).join("\n")}\n${operands.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(play(text, context)).toEqual({ errors: [], output: "Shown 1.\nSet 3.\n".repeat(4) + "Value 3.\n".repeat(5) });
  });

  test("a comment after a unary operator leaves an `if` expression its values", (context) => {
    const values: [string, string][] = [
      ["if a then - --[[c]] 1 else 2", "-1"],
      ["if not --[[c]] a then 1 else 2", "2"],
      ["if b then 1 else #--[[c]] t", "2"],
      ["if b then 1 elseif not --[[c]] --[=[ d ]=] b then 3 else 4", "3"],
      ["if a then - --[[\n  c ]] 1 else 2", "-1"],
    ];
    const text = `store a = true\nstore b = false\nstore t = { 1, 2 }\nstore s = 0\n${values.map(([value], i) => `store x${i} = ${value}\nfunction f${i}()\n  match s\n    | 0 =>\n      local v = ${value}\n      return v\n    | other => return 9\n  end\nend\n`).join("")}scene start\n${values.map(([value, shown], i) => `  & local v = ${value}\n  Value {x${i}} {f${i}()} {v} {${value}}.\n  if (${value}) == ${shown} then\n    Same.\n  end`).join("\n")}\nend\n`;
    expect(errorsOf(text)).toEqual([]);
    expect(play(text, context)).toEqual({ errors: [], output: values.map(([, shown]) => `Value ${shown} ${shown} ${shown} ${shown}.\nSame.\n`).join("") });
  });

  test.each(["1 +", "1 ..", "1 and", "1 <", "not", "-"])("a missing operand after `%s` and a comment over two lines is reported at the comment's end", (operation) => {
    for (const statement of [`a = ${operation}`, `& local v = ${operation}`]) {
      const open = `scene start\n  ${statement} --[[ long\nnote ]]\n`;
      const reports = [open, `${open}end\n`].map((text) => errorsOf(text).filter((error) => !error.includes("missing its closing")));
      expect(reports, statement).toEqual([1, 2].map(() => ["2:7-3:0 Expected identifier when parsing expression, got <eof>"]));
    }
  });

  test("a comment alone in the first arm after a touching `|` stays in the arm", (context) => {
    const arms = ["--[[c]] end", "--[[c]] --[=[ d ]=] end", "--[[c]]\n    | other => s = 9\n  end", "--[[c]] | other => s = 9 end"];
    const text = `store s = 0\n${arms.map((arm, i) => `function f${i}()\n  match match(0) | 0 => 1 | other => 2 end| 1 => ${arm}\n  return 7\nend\n`).join("")}scene start\n${arms.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(tree(text).match(ARMS)).toHaveLength(2 * arms.length);
    expect(play(text, context)).toEqual({ errors: [], output: arms.map(() => "Value 7.\n").join("") });
  });

  test("the word after a `|` that touches a nested alternator's `end` begins the first arm", (context) => {
    const head = "match match(0) | 0 => 1 | other => 2 end";
    const arms = ["s = 3", "s, t = 3, 4", "set(3)", "set'abc'", "if s == 0 then s = 3 end", "while s < 3 do s += 1 end", "for i = 1, 3 do s = i end", "repeat s += 1 until s > 2", "local v = 3 s = v", "do s = 3 end", "return 3"];
    const bodies = arms.flatMap((arm) => [...(arm.startsWith("return") ? [] : [`${head}| 1 => ${arm} | other => s = 9 end`]), `${head}|1 => ${arm}\n    | other => s = 9\n  end`, `${head}| other => ${arm} end s += 0`]);
    const text = `store s = 0\n${bodies.map((body, i) => `function f${i}()\n  local s = 0\n  local t\n  local function set(v) s = if v == 3 then v else #v end\n  ${body}\n  return s\nend\n`).join("")}scene start\n${bodies.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: bodies.map(() => "Value 3.\n").join("") });
  });

  test("a comment between the value and the arms may hold any word", (context) => {
    const comments = ["--[[ a then ]]", "--[[ a ]=] then ]]", "--[[ a ]=] local ]]", "--[[ a ]=] if x ]]", "--[=[ a]] do ]=]"];
    const text = `store s = 0\n${comments.map((comment, i) => `function f${i}()\n  local n = 0\n  match (s) ${comment} | 0 => n = 5 | 1 => n = 6 end\n  return n\nend\nfunction g${i}()\n  match (s) ${comment}\n    | 0 => return 5\n    | 1 => return 6\n  end\nend\n`).join("")}scene start\n${comments.map((_, i) => `  Value {f${i}()} {g${i}()}.`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: comments.map(() => "Value 5 5.\n").join("") });
  });

  test("arms keep the blocks they hold", (context) => {
    const blocks = ["if s == 0 then n = 5 end", "do n = 5 end", "while n < 5 do n += 1 end", "for i = 1, 5 do n = i end"];
    const text = `store s = 0\n${blocks.map((block, i) => `function f${i}()\n  local n = 0\n  match (s) | 0 => ${block} | 1 => n = 7 end\n  queue | ${block} | n = 7 end\n  return n\nend\n`).join("")}scene start\n${blocks.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
    expect(play(text, context)).toEqual({ errors: [], output: blocks.map(() => "Value 5.\n").join("") });
  });

  test.each(["then", "do"].flatMap((stray) => ["s", "(s)", "g(s)"].map((head) => [stray, head] as const)))("a stray `%s` before the bar of `match %s` is the one error", (stray, head) => {
    const text = `function g(a) return a end\nfunction f(s)\n  local v = match ${head} ${stray} | 0 => 3 | 1 => 4 end\n  return v\nend\nscene start\n  Value {f(0)}.\nend\n`;
    expect(errorsOf(text)).toEqual([expect.stringContaining(`Expected the end of the expression, got '${stray}'`)]);
  });

  const lines = (head: string, stray: string) =>
    `function g(a) return a end\nfunction f(s)\n  match ${head} ${stray}\n    | 0 => s = 3\n    | 1 => s = 4\n  end\n  return s\nend\nscene start\n  Value {f(0)}.\nend\n`;

  test.each(["then", "do", "then -- c"].flatMap((stray) => ["s", "s.kind", "1", "true"].map((head) => [stray, head] as const)))("a stray `%s` that ends the line of `match %s` is the one error", (stray, head) => {
    expect(errorsOf(lines(head, stray))).toEqual([expect.stringContaining(`Expected the end of the expression, got '${stray.split(" ")[0]}'`)]);
  });

  test.each(["(s)", "g(s)", '"a"', "{ s }"])("`match %s then` that begins a line may end a header, so it takes no arms from the next line", (head) => {
    expect(tree(lines(head, "then"))).not.toMatch(ARMS);
    expect(errorsOf(lines(head, "then"))).toContainEqual(expect.stringContaining("Expected identifier when parsing expression, got 'then'"));
  });
});

const TYPED: [name: string, before: string, typed: string, after: string][] = [
  ["a function's if", `${HEAD}function f()\n  if WORD`, "(3) then", "\n    s = 1\n  end\n  return s\nend\nscene start\n  Value {f()}.\nend\n"],
  ["a function's while", `${HEAD}function f()\n  while WORD`, "(3) do", "\n    break\n  end\n  return s\nend\nscene start\n  Value {f()}.\nend\n"],
  ["a function's for", `${HEAD}function f()\n  for i = 1, WORD`, "(3) do", "\n    s += i\n  end\n  return s\nend\nscene start\n  Value {f()}.\nend\n"],
  ["a scene's if", `${HEAD}scene start\n  if WORD`, "(3) then", "\n    Hi.\n  end\nend\n"],
  ["a scene's for", `${HEAD}scene start\n  for i = 1, WORD`, "(3) do", "\n    Hi.\n  end\nend\n"],
  ["an `&` line", `${HEAD}scene start\n  & if WORD`, "(3) then", " s = 1 end\n  Hi.\nend\n"],
];

describe.each(["match", "queue"])("typing a call of `%s` in a header (I-4019)", (word) => {
  test.each(TYPED)("in %s reads as a new parse does", (_, before, typed, after) => {
    const [head, tail] = [spell(before, word), spell(after, word)];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    expect(editor.text).toBe(head + typed + tail);
    editor.replace(head.length + 3, head.length + typed.length, "");
    expectParity(editor.registry, URI, editor.text, "keyword removed");
  });

  test.each(TYPED)("in %s reports what a new compile does", (_, before, typed, after) => {
    const [head, tail] = [spell(before, word), spell(after, word)];
    const compiler = new SparkdownCompiler();
    compiler.configure(files(head + tail) as never);
    errorsFrom(compiler);
    const line = head.split("\n").length - 1;
    const column = head.length - head.lastIndexOf("\n") - 1;
    [...typed].forEach((char, i) => {
      const at = { line, character: column + i };
      compiler.updateDocument({
        textDocument: { uri: URI, version: 2 + i },
        contentChanges: [{ range: { start: at, end: at }, text: char }],
      } as never);
      const text = head + typed.slice(0, i + 1) + tail;
      expect(errorsFrom(compiler), typed.slice(0, i + 1)).toEqual(errorsOf(text));
    });
    expect(errorsFrom(compiler)).toEqual([]);
  });

  test("both engines give the headers the same scopes", async () => {
    const lines = ["  if WORD(1) then", "    s = 1", "  end", "  while not WORD{1} do s = 2 end", '  for i = 1, WORD"a" do s = 3 end', "  local v = WORD(1) if v then s = 4 end", "  while s < 1 and", "  WORD(1) do s = 5 end", "  match s then", "    | 1 => s = 6", "  end", "  for i = 1, 2 do WORD(i) break end", "  WORD(1)if s then s = 7 end", "  WORD[[a]] --[[c]] if s then s = 8 end", "  if WORD[[a]][1] then s = 9 end", "  WORD(1) --[[ b[1] ]] --[=[ c]]d ]=] if s then s = 10 end", "  local w = WORD(1) :: number? if w then s = 11 end"];
    const text = spell(`${HEAD}function f()\n${lines.join("\n")}\nend\nscene start\n  if WORD(1) then\n    Hi.\n  end\n  for i = 1, WORD(1) do\n    Ho.\n  end\nend\n`, word);
    const result = await compareEnginesFull(text);
    expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
  });
});
