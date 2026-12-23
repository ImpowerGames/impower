import { describe, expect, test } from "vitest";
import { dumpTree, stripAnsi } from "../compiler/grammarSnapshot";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { runConformanceSource } from "./conformanceTestHarness";
import { testCompiler } from "../engineUnderTest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { officialSyntaxErrors } from "../compiler/officialSyntax";

function compileAndCapture(source: string, context: RecordingContext): {
  errors: string[];
  recorded: unknown[];
  text: string;
} {
  const { story } = recordedStory(new Map([[MAIN_FILE, source]]), "story", context);
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  const errors: string[] = [];
  story.onError = (m: string) => errors.push(m);
  const text = story.ContinueMaximally();
  return { errors, recorded, text };
}

function ifDiagnostics(source: string): string[] {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  return Object.values(result.program.diagnostics ?? {})
    .flat()
    .filter((d: any) => String(d.message?.value ?? d.message).includes("when parsing"))
    .map((d: any) => {
      const { start, end } = d.range;
      return `${start.line + 1}:${start.character + 1}-${end.line + 1}:${end.character + 1} ${d.message?.value ?? d.message}`;
    });
}

function officialIfDiagnostics(source: string): string[] {
  return officialSyntaxErrors(source)
    .filter((e) => e.message.includes("when parsing"))
    .map((e) => {
      const { begin, end } = e.location;
      return `${begin.line + 1}:${begin.column + 1}-${end.line + 1}:${end.column + 1} ${e.message}`;
    });
}

function officialFunctionIfDiagnostics(source: string): string[] {
  const from = source.indexOf("function f(");
  const to = source.indexOf("\nend\n", from) + "\nend\n".length;
  const lines = source.slice(0, from).split("\n").length - 1;
  return officialIfDiagnostics(source.slice(from, to))
    .map((d) => d.replace(/^(\d+):(\d+)-(\d+):(\d+)/, (_m, l1, c1, l2, c2) => `${Number(l1) + lines}:${c1}-${Number(l2) + lines}:${c2}`))
    .sort();
}

function sortedIfDiagnostics(source: string): string[] {
  return ifDiagnostics(source).sort();
}

function reassignmentCount(source: string): number {
  return stripAnsi(dumpTree(source)).match(/\bLuauReassignment \[/g)?.length ?? 0;
}

describe("if-then-else expressions", () => {
  test("statement, paren, call-arg, and operand positions", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local a = if true then 1 else 2
host_record(a)
local b = if false then 1 else 2
host_record(b)
host_record((if true then "A" else "B"))
host_record(if false then "A" else "B")
host_record(7 + if true then 10 else 20)
host_record((7 + if false then 10 else 20) == 27)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, 2, "A", "B", 17, true]);
  });

  test("elseif chains evaluate in order", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function pick(c1, c2, c3)
return if c1 then 10 elseif c2 then 20 elseif c3 then 30 else 40
end

function run()
host_record(pick(false, false, false))
host_record(pick(false, false, true))
host_record(pick(false, true, true))
host_record(pick(true, true, true))
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([40, 30, 20, 10]);
  });

  test("only the taken arm evaluates", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local counter = 0
local function add(n)
counter += n
return counter
end
local r = if true then add(7) else add(17)
host_record(r)
host_record(counter)
local r2 = if false then add(100) else add(3)
host_record(r2)
host_record(counter)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([7, 7, 10, 10]);
  });

  test("nested ternary in condition position, with and without parens", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function truthy()
return true
end

function run()
host_record((if (if truthy() then false else true) then 10 else 20))
host_record((if if truthy() then false else true then 10 else 20))
host_record(if truthy() then 10 else if truthy() then 20 else 30)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([20, 20, 10]);
  });
});

describe("if expression as a statement condition", () => {
  test("issue sources through the conformance harness", (context) => {
    const cases = [
      `local r = "none"\nif if true then true else false then\n  r = "a"\nend\nassert(r == "a", r)`,
      `local c = true\nlocal r = "none"\nif if c then 1 else nil then\n  r = "a"\nend\nassert(r == "a", r)`,
      `local r = "none"\nif if true then false else true then\n  r = "wrong"\nelseif true then\n  r = "b"\nend\nassert(r == "b", r)`,
    ];
    const results = cases.map((source) => {
      const r = runConformanceSource(source, context);
      return [r.returnedOK, r.errorMessages];
    });
    expect(results).toEqual([
      [true, []],
      [true, []],
      [true, []],
    ]);
  });

  test("if statement takes the then branch when the expression is true", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local c = true
local r = "none"
if if true then true else false then
  r = "a"
end
host_record(r)
if if c then 1 else nil then
  r = "b"
end
host_record(r)
if if c then nil else 1 then
  r = "wrong"
else
  r = "c"
end
host_record(r)
if if c then false else true then
  r = "wrong"
elseif if c then true else false then
  r = "d"
end
host_record(r)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "c", "d"]);
  });

  test("elseif chains and nested else arms inside the condition", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local c = false
local r = "none"
if if c then false elseif true then 2 else nil then
  r = "a"
end
host_record(r)
if if c then nil else if c then nil else 3 then
  r = "b"
end
host_record(r)
if if c then nil else (if true then 4 else nil) then
  r = "c"
end
host_record(r)
local v = if (if c then 1 else 2) == 2 then "d" else "wrong"
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "c", "d"]);
  });

  test("while loop runs while the expression is true", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local n = 0
while if n < 3 then true else false do
  n += 1
end
host_record(n)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([3]);
  });

  test("elseif conditions that begin with an operator or a function literal", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local x = false
local y = false
local t = {1}
local n = 5
host_record(if x then 1 elseif not y then 2 else 3)
host_record(if x then 1 elseif #t then 2 else 3)
host_record(if x then 1 elseif -n then 2 else 3)
host_record(if x then 1 elseif function() return 1 end then 2 else 3)
local r = "none"
if if x then nil elseif not y then 1 else nil then
  r = "a"
end
host_record(r)
local v = if x then 1 elseif function(l0)
  return l0
end then 2 else 3
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([2, 2, 2, 2, "a", 2]);
  });

  test("an else arm glued to the enclosing then", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local c = true
host_record(if if c then false else (true)then "A" else "B")
host_record(if if c then false else "x"then "A" else "B")
host_record(if if c then false else {}then "A" else "B")
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["B", "B", "B"]);
  });

  test("if statement and while loop with an else arm glued to their then or do", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local c = false
local r = "none"
if if c then false else (true)then
  r = "a"
end
host_record(r)
if if c then false else "x"then
  r = "b"
end
host_record(r)
if false then
  r = "wrong"
elseif if c then false else {}then
  r = "c"
end
host_record(r)
if if (c)then false else (true)then
  r = "d"
end
host_record(r)
if (not c)then
  r = "e"
end
host_record(r)
local n = 0
while if n < 3 then true else (false)do
  n += 1
end
host_record(n)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "c", "d", "e", 3]);
  });

  test("an else arm ending in a vararg glued to the enclosing then", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function pick(c, ...)
  return if if c then false else ...then "A" else "B"
end

function take(c, ...)
  local r = "none"
  if if c then false else ...then
    r = "a"
  end
  return r
end

function run()
local a = pick(false, 1)
host_record(a)
local b = pick(false, false)
host_record(b)
local c = take(false, 1)
host_record(c)
local d = take(false, false)
host_record(d)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["A", "B", "a", "none"]);
  });

  test("an else arm ending in a regex literal glued to the enclosing then", (context) => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

scene start
  & run()
  done
end

function run()
local c = false
local r = "none"
if if c then false else @/x/then
  r = "a"
end
host_record(r)
if if c then false else @/x/githen
  r = "b"
end
host_record(r)
local v = if if c then false else @/x/then "A" else "B"
host_record(v)
end
`, context);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["a", "b", "A"]);
  });
});

describe("a name ending in if as an arm", () => {
  test("evaluates to the name's value", (context) => {
    const r = runConformanceSource(`local motif = 7
assert((if true then motif else 2) == 7)
print(if true then motif else 2)
local v = if false then 1 elseif true then motif else 2
assert(v == 7)
if motif == 7 then
  local w = if false then 1 else motif
  assert(w == 7)
end`, context);
    expect({
      returnedOK: r.returnedOK,
      errors: r.errorMessages,
      warnings: r.warningMessages,
    }).toEqual({ returnedOK: true, errors: [], warnings: [] });
  });
});

describe("if expression across lines", () => {
  test.for<[string, string, string]>([
    [
      "condition on its own line",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local y = if false\n    then 1 else 2\n  return y\nend\n",
      "Value 2.\n",
    ],
    [
      "one clause per line",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local x = if true\n    then 1\n    else 2\n  return x\nend\n",
      "Value 1.\n",
    ],
    [
      "else arm on the next line",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local x = if false then 1\n    else 2\n  return x\nend\n",
      "Value 2.\n",
    ],
    [
      "returned",
      "scene start\n  Value {f(false)}.\nend\nfunction f(x)\n  return if x\n    then 1\n    else 3\nend\n",
      "Value 3.\n",
    ],
    [
      "elseif chain",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local x = if false\n    then 1\n    elseif true\n    then 2\n    else 3\n  return x\nend\n",
      "Value 2.\n",
    ],
    [
      "a value on the line after then and else",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local x = if false\n  then\n    1\n  else\n    2\n  return x\nend\n",
      "Value 2.\n",
    ],
    [
      "nested",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local y = if true\n    then if false\n      then 1\n      else 2\n    else 3\n  return y\nend\n",
      "Value 2.\n",
    ],
    [
      "a condition and an arm split inside parentheses",
      "scene start\n  Value {f(true, true)}.\nend\nfunction f(a, b)\n  local y = if (a and\n    b)\n    then (1\n      + 10)\n    else 2\n  return y\nend\n",
      "Value 11.\n",
    ],
    [
      "a continuation line in the condition and the then arm",
      "scene start\n  Value {f({ok = true, a = 1})}.\nend\nfunction f(t)\n  local y = if t\n    .ok\n    then t\n      .a\n      + 10\n    else 2\n  return y\nend\n",
      "Value 11.\n",
    ],
    [
      "a continuation line in an elseif condition",
      "scene start\n  Value {f(2)}.\nend\nfunction f(c)\n  local y = if c\n    == 1\n    then 1\n    elseif c\n      == 2\n    then 2\n    else 3\n  return y\nend\n",
      "Value 2.\n",
    ],
    [
      "an operation after the else arm's value on its line",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = if c then 1 else 2 + 10\n  return y\nend\n",
      "Value 1 12.\n",
    ],
    [
      "a continuation line after the else arm's value",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = if c then 1 else 2\n    + 10\n  return y\nend\n",
      "Value 1 12.\n",
    ],
    [
      "a continuation line after the else arm, with an operand before the expression",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = 100 + if c then 1 else 2\n    + 10\n  return y\nend\n",
      "Value 101 112.\n",
    ],
    [
      "a minus line after the else arm's value",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = if c then 1 else 20\n    - 1\n  return y\nend\n",
      "Value 1 19.\n",
    ],
    [
      "a continuation line after a returned else arm",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  return if c then 1 else 2\n    + 10\nend\n",
      "Value 1 12.\n",
    ],
    [
      "a continuation line after a nested else arm",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = if c then 1 else if c == true then 2 else 3\n    + 10\n  return y\nend\n",
      "Value 1 13.\n",
    ],
    [
      "a line that begins with and or or in the condition, an arm and after the else value",
      "scene start\n  Value {f(false)} {f(true)}.\nend\nfunction f(c)\n  local y = if c\n    or false\n    then 5\n      and 6\n    else nil\n      or 7\n  return y\nend\n",
      "Value 7 6.\n",
    ],
    [
      "a line that begins with or after a value in brackets and in a statement",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local a = (false\n    or true)\n  local b = false\n    or a\n  return if b then 1 else 2\nend\n",
      "Value 1.\n",
    ],
    [
      "arms that begin with a unary operator",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = if c\n    then -1\n    else if not c then 2 else 3\n  return y\nend\n",
      "Value -1 2.\n",
    ],
    [
      "a continuation line after a bracketed if expression",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = (if c then 1 else 2)\n    + 10\n  return y\nend\n",
      "Value 11 12.\n",
    ],
    [
      "a continuation line after a call whose last argument is an if expression",
      "scene start\n  Value {f(true)} {f(false)}.\nend\nfunction f(c)\n  local y = tostring(if c then 1 else 2)\n    .. \"0\"\n  return y\nend\n",
      "Value 10 20.\n",
    ],
    [
      "a minus line and an indexer line in the then arm",
      "scene start\n  Value {f({5})}.\nend\nfunction f(t)\n  local y = if t\n    then t\n      [1]\n      - 1\n    else 2\n  return y\nend\n",
      "Value 4.\n",
    ],
    [
      "nested on the line after then",
      "scene start\n  Value {f(true, false)}.\nend\nfunction f(a, b)\n  local y = if a\n    then\n      if b\n        then 1\n        else 2\n    else 3\n  return y\nend\n",
      "Value 2.\n",
    ],
    [
      "nested in the else arm",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local y = if false\n    then 1\n    else if nil\n      then 2\n      else 3\n  return y\nend\n",
      "Value 3.\n",
    ],
    [
      "a call argument",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  return tostring(if false\n    then 1\n    else 2)\nend\n",
      "Value 2.\n",
    ],
    [
      "an operand",
      "scene start\n  Value {f()}.\nend\nfunction f()\n  local x = 10 + if false\n    then 1\n    else 2\n  return x\nend\n",
      "Value 12.\n",
    ],
  ])("%s", ([_name, source, expected], context) => {
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect({
      errors: ctx.errorMessages,
      warnings: ctx.warningMessages,
      text: ctx.story.ContinueMaximally(),
    }).toEqual({ errors: [], warnings: [], text: expected });
  });
});

describe("if expression with an = before its else", () => {
  test.for<[string, string]>([
    ['local x = if t[1] then {a = "y"} else 2\n  return x.a', "Value y.\n"],
    ['local x = if t then {[1] = "y"} else 2\n  return x[1]', "Value y.\n"],
    ['return if true then "a=b" else "c"', "Value a=b.\n"],
    ["return if next({a = 1}) then 1 else 2", "Value 1.\n"],
  ])("%s", ([body, expected], context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  Value {f()}.\nend\nfunction f()\n  local t = {1}\n  ${body}\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(expected);
  });
});

describe("if expression without an else", () => {
  const MISSING_CONDITION = "Expected identifier when parsing expression";
  const MISSING_THEN = "Expected 'then' when parsing if then else expression";
  const MISSING_ELSE = "Expected 'else' when parsing if then else expression";

  test.for<[string, string, string]>([
    ["no then yet", "  local y = if true\n", MISSING_THEN],
    ["no else yet", "  local y = if true\n    then 1\n", MISSING_ELSE],
    ["no else on one line", "  local y = if true then 1\n", MISSING_ELSE],
    ["a bare if", "  local y = if\n", MISSING_CONDITION],
    ["no then after elseif", "  local y = if false then 1\n    elseif true\n", MISSING_THEN],
  ])("%s: reports it and keeps what follows", ([_name, partial, message], context) => {
    const ctx = makeRuntimeStoryFromSource(
      `function f()\n${partial}  return y\nend\nfunction g()\n  return 6\nend\nscene start\n  The door is open.\n  Sum {g()}.\n  You walk through it.\nend\n`, context,
    );
    expect(ctx.errorMessages.filter((m) => m.includes("when parsing"))).toEqual(
      expect.arrayContaining([expect.stringContaining(message)]),
    );
    expect(ctx.warningMessages.filter((m) => m.includes("Unknown global"))).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(
      "The door is open.\nSum 6.\nYou walk through it.\n",
    );
  });

  test("in a call argument, an index and a table", (context) => {
    for (const expr of ["print(if c then 1)", "local t = {}\n  print(t[if c then 1])", "local t = {if c then 1}"]) {
      const ctx = makeRuntimeStoryFromSource(`function f(c)\n  ${expr}\nend\n`, context);
      expect(ctx.errorMessages.filter((m) => m.includes(MISSING_ELSE)), expr).toHaveLength(1);
    }
  });

  test.for<[string, string, string, string]>([
    ["no then before elseif", "  local y = if true elseif false then 1 else 2\n", MISSING_THEN, "2:13-2:15"],
    ["an empty then arm", "  local y = if true then\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "3:3-3:7"],
    ["an empty else arm", "  local y = if true then 1 else\n", `${MISSING_CONDITION}, got 'return'`, "3:3-3:9"],
    ["a then arm with only a comment", "  local y = if true then -- no value\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "3:3-3:7"],
    ["a then arm with only a continuation line", "  local y = if true then\n    + 1\n  else 2\n", `${MISSING_CONDITION}, got '+'`, "3:5-3:6"],
    ["a then arm with only a minus", "  local y = if true then\n    -\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "4:3-4:7"],
    ["a then arm with only not", "  local y = if true then\n    not\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "4:3-4:7"],
    ["a then arm with only a length operator", "  local y = if true then\n    #\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "4:3-4:7"],
    ["a then arm with only a chain of unary operators", "  local y = if true then\n    not not\n  else 2\n", `${MISSING_CONDITION}, got 'else'`, "4:3-4:7"],
    ["a then arm with only a cast","  local y = if true then\n    :: number\n  else 2\n", MISSING_CONDITION, "2:21-2:25"],
    ["an empty elseif arm", "  local y = if false then 1\n    elseif true then\n    else 2\n", `${MISSING_CONDITION}, got 'else'`, "4:5-4:9"],
    ["no then after elseif", "  local y = if false then 1\n    elseif true\n", MISSING_THEN, "3:5-3:11"],
  ])("%s: reports Luau's errors and keeps what follows", ([_name, partial, message], context) => {
    const source = `function f()\n${partial}  return y\nend\nfunction g()\n  return 6\nend\nscene start\n  Sum {g()}.\n  You walk through it.\nend\n`;
    expect(ifDiagnostics(source)).toEqual(expect.arrayContaining([expect.stringContaining(message)]));
    expect(sortedIfDiagnostics(source)).toEqual(officialFunctionIfDiagnostics(source));
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.warningMessages.filter((m) => m.includes("Unknown global"))).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Sum 6.\nYou walk through it.\n");
  });

  test("a then arm at column 0 on the line after then is read as Luau reads it", (context) => {
    const source = "function f()\n  local y = if true then\n1\n  else 2\n  return y\nend\nscene start\n  Sum {f()}.\nend\n";
    expect(ifDiagnostics(source)).toEqual([]);
    expect(officialSyntaxErrors(source.slice(0, source.indexOf("scene start")))).toEqual([]);
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Sum 1.\n");
  });

  test.for<[string, string, string, string]>([
    ["a then arm with only a comment", "  local y = if true\n    then -- still writing\n", `${MISSING_CONDITION}, got 'end'`, "4:1-4:4"],
    ["no else yet", "  local y = if true\n    then 1\n", `${MISSING_ELSE}, got 'end'`, "4:1-4:4"],
    ["no then yet", "  local y = if true\n", MISSING_THEN, "2:13-2:15"],
    ["a reassignment with no else yet", "  x = if true\n    then 1\n", `${MISSING_ELSE}, got 'end'`, "4:1-4:4"],
  ])("%s, right before the function's end: keeps the next function", ([_name, body, message], context) => {
    const source = `function f()\n${body}end\nfunction g()\n  return 6\nend\nscene start\n  Sum {g()}.\nend\n`;
    expect(ifDiagnostics(source)).toEqual(expect.arrayContaining([expect.stringContaining(message)]));
    expect(sortedIfDiagnostics(source)).toEqual(officialFunctionIfDiagnostics(source));
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.story.ContinueMaximally()).toBe("Sum 6.\n");
  });

  test.each([
    ["an & statement before story", "scene start\n  & x = 0\n  & x = if true then 1\n  Story follows.\nend\n", `3:23-3:23 ${MISSING_ELSE}, got <eof>`],
    ["an & statement before another", "scene start\n  & x = 0\n  & x = if true then 1\n  & x = 2\nend\n", `3:23-3:23 ${MISSING_ELSE}, got <eof>`],
    ["an & statement before a scene's end", "scene s\n  & x = if true then 1\nend\n", `2:23-2:23 ${MISSING_ELSE}, got <eof>`],
    ["a store declaration before story", "store x = if true then 1\nscene start\n  Story follows.\nend\n", `1:25-1:25 ${MISSING_ELSE}, got <eof>`],
  ])("in %s: reports it where Sparkdown ends the expression", (_name, source, diagnostic) => {
    expect(ifDiagnostics(source)).toEqual([diagnostic]);
  });

  describe.each<[string, string, string]>([
    ["an & statement", "scene start\n  & x = ", "\n  Story follows.\nend\n"],
    ["an & local", "scene start\n  & local x = ", "\nend\n"],
    ["a store declaration", "store x = ", "\nscene start\n  Story follows.\nend\n"],
    ["a top-level local", "local x = ", "\nscene start\n  Story follows.\nend\n"],
  ])("a missing then in %s", (_where, before, after) => {
    test.each([
      ["nothing after the condition", "if true"],
      ["a comment after the condition", "if true -- later"],
      ["a value after the condition", "if true 1 else 2"],
      ["an elseif after the condition", "if true elseif false then 1 else 2"],
      ["an else after the condition", "if true else 2"],
      ["nothing after an elseif condition", "if false then 1 elseif true"],
      ["a value after an elseif condition", "if false then 1 elseif true 2 else 3"],
      ["a closing parenthesis", "(if true)"],
      ["a closing brace", "{if true}"],
      ["a comma", "tostring(if true, 2)"],
      ["a nested if expression as the condition", "if if true then 1 else 2"],
      ["two unfinished if expressions", "if if true"],
    ])("%s: reports only Luau's error, at the next token", (_name, expression) => {
      const start = before.split("\n");
      const line = start.length;
      const column = start[start.length - 1]!.length;
      const official = officialSyntaxErrors(`x = ${expression}`).map(
        ({ message, location: { begin, end } }) =>
          `${line}:${begin.column - 4 + column + 1}-${line}:${end.column - 4 + column + 1} ${message}`,
      );
      expect(official).toHaveLength(1);
      expect(official[0]).toContain(`${MISSING_THEN}, got `);
      expect(ifDiagnostics(`${before}${expression}${after}`)).toEqual(official);
    });

    test.each(["if not", "if 1 +"])("%s: reports only the missing operand", (expression) => {
      expect(ifDiagnostics(`${before}${expression}${after}`)).toEqual([
        expect.stringContaining(`${MISSING_CONDITION}, got <eof>`),
      ]);
    });
  });

  test("a regex as the condition reports the missing then at the next token", () => {
    expect(ifDiagnostics("scene start\n  & x = if @/x/gi 1 else 2\nend\n")).toEqual([`2:19-2:20 ${MISSING_THEN}, got '1'`]);
    expect(ifDiagnostics("function f()\n  return if @/x/gi\nend\n")).toEqual([`3:1-3:4 ${MISSING_THEN}, got 'end'`]);
  });

  test("a missing then inside a story condition is reported once", () => {
    expect(ifDiagnostics("scene start\n  if (if true) then\n    Hi.\n  end\nend\n")).toEqual([`2:14-2:15 ${MISSING_THEN}, got ')'`]);
    expect(ifDiagnostics("scene start\n  if if true -- then\n    Hi.\n  end\nend\n")).toEqual([expect.stringContaining(`${MISSING_THEN}, got <eof>`)]);
  });

  test("a missing then in a Sparkle prop binding is reported at the closing brace", () => {
    expect(ifDiagnostics('view main {\n  text "x" #opacity={if true}\n}\n')).toEqual([`2:29-2:30 ${MISSING_THEN}, got '}'`]);
  });

  test("an & statement ends before a following narrative then line", (context) => {
    const source = `scene start\n  & x = 0\n  & x = if true\n    then 1\n  x = 6\n  Value {x}.\nend\n`;
    expect(ifDiagnostics(source)).toEqual([`3:16-3:16 ${MISSING_THEN}, got <eof>`]);
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.story.ContinueMaximally()).toBe("then 1\nValue 6.\n");
  });

  test.for<[string, string]>([
    ["a reassignment", "="],
    ["a compound assignment", "+="],
  ])("in %s, followed by a statement at column 0", ([_name, op], context) => {
    const source = `function f()\n  local x = 0\n  x ${op} if true\n    then 1\nx = 6\n  return x\nend\nscene start\n  Value {f()}.\nend\n`;
    expect(ifDiagnostics(source)).toContain(`5:1-5:2 ${MISSING_ELSE}, got 'x'`);
    expect(sortedIfDiagnostics(source)).toEqual(officialFunctionIfDiagnostics(source));
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.story.ContinueMaximally()).toBe("Value 6.\n");
  });

  test.for<[string, string, string, string | null]>([
    ["no then yet", "  x = if true\n", "luau", "Value 6.\n"],
    ["then ending the line", "  x = if true then\n", `3:15-3:19 ${MISSING_CONDITION}`, null],
    ["else ending the line", "  x = if false then 1 else\n", `3:23-3:27 ${MISSING_CONDITION}`, null],
    ["no then after elseif", "  x = if false then 1\n    elseif true\n", "luau", "Value 6.\n"],
  ])("in a reassignment with %s, followed by a reassignment at column 0", ([_name, partial, diagnostic, value], context) => {
    const source = `function f()\n  local x = 0\n${partial}x = 6\n  return x\nend\nscene start\n  Value {f()}.\nend\n`;
    if (diagnostic === "luau") expect(sortedIfDiagnostics(source)).toEqual(officialFunctionIfDiagnostics(source));
    else expect(ifDiagnostics(source)).toEqual([diagnostic]);
    expect(reassignmentCount(source)).toBe(2);
    if (value !== null) {
      const ctx = makeRuntimeStoryFromSource(source, context);
      expect(ctx.story.ContinueMaximally()).toBe(value);
    }
  });

  test.for<[string, string]>([
    ["a return", "return 6"],
    ["a local declaration", "local y = 6\nx = y"],
    ["a call", "set(6)"],
    ["an if statement", "if true then x = 6 end"],
    ["a do block", "do x = 6 end"],
    ["a while loop", "while x ~= 6 do x = 6 end"],
    ["a for loop", "for i = 6, 6 do x = i end"],
  ])("in a reassignment, followed by %s at column 0", ([_name, next], context) => {
    const source = `store x = 0\nfunction set(v)\n  x = v\nend\nfunction f()\n  x = if true\n    then 1\n${next}\n  return x\nend\nscene start\n  Value {f()}.\nend\n`;
    expect(ifDiagnostics(source)).toEqual(expect.arrayContaining([expect.stringMatching(/^8:1-8:\d+ Expected 'else' when parsing if then else expression, got '/)]));
    expect(sortedIfDiagnostics(source)).toEqual(officialFunctionIfDiagnostics(source));
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.story.ContinueMaximally()).toBe("Value 6.\n");
  });

  test.for<[string, string, string]>([
    ["then and else at column 0", "local a = true\nlocal x = if a\nthen 1\nelse 2\n", "Value 1.\n"],
    ["a continuation at column 0", 'local a = true\nlocal x = if a then "x"\n.. "z"\nelse "y"\n', "Value xz.\n"],
    ["an else value at column 0", 'local a = false\nlocal x = if a then "a" else\n"c"\n', "Value c.\n"],
    ["an else value at column 0 that is a name", "local a = false\nlocal n = 4\nlocal x = if a then 1 else\nn\n", "Value 4.\n"],
  ])("%s stays in the expression", ([_name, lines, value], context) => {
    const ctx = makeRuntimeStoryFromSource(`function f()\n${lines}return x\nend\nscene start\n  Value {f()}.\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe(value);
  });

  test("in a Sparkle prop binding", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `layout main {\n  text "x" #opacity={if true then 1}\n}\n`, context,
    );
    expect(ctx.errorMessages.filter((m) => m.includes(MISSING_ELSE))).toHaveLength(1);
  });

  test("display text may leave out the else", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start\n  A {if f() then "B"}.\nend\nfunction f()\n  return true\nend\n`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("A B.\n");
  });

  test("a display line that is only the interpolation may leave out the else", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  {if f() then "A"}\n  {if false then "x" elseif f() then "B"}\nend\nscene main\n  {if f() then "C"}\nend\nfunction f()\n  return true\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("A\nB\n");
  });

  test("choice text may leave out the else", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      `scene start\n  choose\n    * [Take {if f() then "it"}]\n  end\nend\nfunction f()\n  return true\nend\n`, context,
    );
    expect(ctx.errorMessages).toEqual([]);
    ctx.story.ContinueMaximally();
    expect(ctx.story.currentChoices.map((c) => c.text)).toEqual(["Take it"]);
  });
});

describe("clause-less if in display text", () => {
  test("shows its condition's value", (context) => {
    const { errors, text } = compileAndCapture(`scene start
  The value is {if pick()}.
  done
end

function pick()
  return 7
end
`, context);
    expect(errors).toEqual([]);
    expect(text).toContain("The value is 7.");
  });
});
