import { describe, expect, test } from "vitest";
import { testStory } from "../engineUnderTest";
import { compileScript, describeRoot, errorsOf, programSession, recordedScript, storyRun } from "../program/programHarness";
import { makeRuntimeStoryFromSource, runToEnd, type RecordingContext } from "./runtimeRecordingHarness";
import * as internal from "./runtimeTestHarness";

const lines = (...parts: string[]) => parts.join("\n") + "\n";
const inScene = (...body: string[]) => ["scene start", ...body.filter((line) => line).map((line) => `  ${line}`), "end"];

const run = (context: RecordingContext, source: string) => {
  const ctx = makeRuntimeStoryFromSource(source, context);
  return { output: runToEnd(ctx.story), errors: ctx.errorMessages };
};

const calls = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1} {f()}.`);
const valuesOf = (output: string) =>
  output
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\d+ (.*)\.$/, "$1"));

const TRAIL = ['store trail = ""', "function add(s)", "  trail = trail .. s", "end"];

const isPermutation = (values: string[], of: string[]) => [...values].sort().join() === [...of].sort().join();

const SEQUENTIAL: [string, (values: string[]) => void][] = [
  ["queue", (v) => expect(v).toEqual(["a", "b", "c", "nil", "nil"])],
  ["cycle", (v) => expect(v).toEqual(["a", "b", "c", "a", "b"])],
  ["chain", (v) => expect(v).toEqual(["a", "b", "c", "c", "c"])],
  [
    "shuffle",
    (v) => {
      expect(isPermutation(v.slice(0, 3), ["a", "b", "c"])).toBe(true);
      expect(v.slice(3).every((x) => ["a", "b", "c"].includes(x))).toBe(true);
    },
  ],
  [
    "shuffle queue",
    (v) => {
      expect(isPermutation(v.slice(0, 3), ["a", "b", "c"])).toBe(true);
      expect(v.slice(3)).toEqual(["nil", "nil"]);
    },
  ],
  [
    "shuffle cycle",
    (v) => {
      expect(isPermutation(v.slice(0, 3), ["a", "b", "c"])).toBe(true);
      expect(v.slice(3).every((x) => ["a", "b", "c"].includes(x))).toBe(true);
    },
  ],
  [
    "shuffle chain",
    (v) => {
      expect(isPermutation(v.slice(0, 2), ["a", "b"])).toBe(true);
      expect(v.slice(2)).toEqual(["c", "c", "c"]);
    },
  ],
];

describe("a sequential alternator used as a value in a function (I-1284)", () => {
  test.for(SEQUENTIAL)("%s, in a local's value, shares one count across calls", ([keyword, check], context) => {
    const { output, errors } = run(context, lines("function f()", `  local v = ${keyword} | "a" | "b" | "c" end`, "  return v", "end", ...inScene(...calls(5))));
    expect(errors).toEqual([]);
    check(valuesOf(output));
  });

  test.for(SEQUENTIAL)("%s, returned", ([keyword, check], context) => {
    const { output, errors } = run(context, lines("function f()", `  return ${keyword} | "a" | "b" | "c" end`, "end", ...inScene(...calls(5))));
    expect(errors).toEqual([]);
    check(valuesOf(output));
  });

  test.for(SEQUENTIAL)("%s, nested in an `if` block", ([keyword, check], context) => {
    const { output, errors } = run(context,
      lines("function f()", "  if true then", `    return ${keyword} | "a" | "b" | "c" end`, "  end", "  return 0", "end", ...inScene(...calls(5))),
    );
    expect(errors).toEqual([]);
    check(valuesOf(output));
  });

  test("the ticket's function: the arm after the first `|` (a head is no arm, I-1446)", (context) => {
    expect(run(context, lines("function f()", '  local line = cycle "a" | "b" end', "  return line", "end", ...inScene("Value {f()}.")))).toEqual({
      output: "Value b.\n",
      errors: ["A `cycle` takes no value before its first `|`; write its arms as `| ...`"],
    });
  });

  test("a value of any kind, and an argument", (context) => {
    const { output, errors } = run(context, lines("function f()", '  return tostring(cycle | 1 | { 2 } | "x" end) .. "!"', "end", ...inScene(...calls(3))));
    expect(errors).toEqual([]);
    expect(valuesOf(output)).toEqual(["1!", expect.stringMatching(/^table/), "x!"]);
  });

  test.for([
    ["cycle, as a value", "  local v = cycle | local x = 3 x end", "  return tostring(v) .. tostring(x)", "Value 37."],
    ["match, as a value", '  local v = match "a" | a = local x = 3 x end', "  return tostring(v) .. tostring(x)", "Value 37."],
    ["cycle, as a statement", "  cycle | local x = 3 display(x) end", "  return tostring(x)", "Value 37."],
  ] as const)("%s: an arm's local is gone after the alternator", ([_name, alternator, after, output], context) => {
    expect(run(context, lines("function f(x)", alternator, after, "end", ...inScene("Value {f(7)}.")))).toEqual({ output: `${output}\n`, errors: [] });
  });

  test.for([
    ["as a value", ["  return cycle |", "    @native function g() return 3 end", "    g()", "  end"]],
    ["as a statement", ["  cycle |", "    @native function g() return 3 end", "    display(g())", "  end", '  return ""']],
  ] as const)("an attributed named function in an arm is declared, %s", ([_name, body], context) => {
    expect(run(context, lines("function f()", ...body, "end", ...inScene("Value {f()}.")))).toEqual({ output: "Value 3.\n", errors: [] });
  });

  test.for([
    ["on the until line", ["  return cycle | local n = 0 repeat n = n + 1 until n == 2 n end"]],
    ["on the next line", ["  return cycle | local n = 0 repeat n = n + 1 until n == 2", "    n end"]],
  ] as const)("an arm's last value after a repeat loop, %s, is the arm's value", ([_name, body], context) => {
    expect(run(context, lines("function f()", ...body, "end", ...inScene("Value {f()}.")))).toEqual({ output: "Value 2.\n", errors: [] });
  });

  test("an arm that is a function with no name gives that function", (context) => {
    expect(run(context, lines("function f()", "  return cycle | function() return 3 end end", "end", ...inScene("local g = f()", "Value {type(g)} {g()}.")))).toEqual({
      output: "Value function 3.\n",
      errors: [],
    });
  });

  test("an empty arm gives nil", (context) => {
    const { output, errors } = run(context, lines("function f()", '  return cycle | "a" | | "c" end', "end", ...inScene(...calls(3))));
    expect(errors).toEqual([]);
    expect(valuesOf(output)).toEqual(["a", "nil", "c"]);
  });

  test("an arm's calls run, and its last value is the value", (context) => {
    const { output, errors } = run(context, lines(...TRAIL, "function f()", '  return cycle | add("a") "A" | add("b") "B" end', "end", ...inScene(...calls(3), "Log {trail}.")));
    expect(errors).toEqual([]);
    expect(output).toBe("1 A.\n2 B.\n3 A.\nLog aba.\n");
  });

  test("in a top-level store's value and a scene's local's value", (context) => {
    expect(run(context, lines('store s = queue | "x" | "y" end', ...inScene('local v = cycle | "a" | "b" end', "Top {v} {s}.")))).toEqual({
      output: "Top a x.\n",
      errors: [],
    });
  });

  test("in a Luau string's interpolation, where nil is written as Luau writes it", (context) => {
    const { output, errors } = run(context, lines("function f()", '  return "x{queue | "a" | "b" end}"', "end", ...inScene(...calls(3))));
    expect(errors).toEqual([]);
    expect(valuesOf(output)).toEqual(["xa", "xb", "xnil"]);
  });
});

describe("an arm's last call gives one value, as an if expression's arm does (round 1, comment 6346619040)", () => {
  const PAIR = ['function pair() return "a", "b" end', "function none() end"];

  test.for([
    ["cycle", "cycle | pair() end", "cycle | none() end"],
    ["match", 'match "k" | k = pair() end', 'match "k" | k = none() end'],
    ["plural", "plural(1) | one = pair() | other = 0 end", "plural(1) | one = none() | other = 0 end"],
  ] as const)("%s: a call's values are cut to its first, and none is nil", ([_name, several, none], context) => {
    const { output, errors } = run(context,
      lines(
        ...PAIR,
        "function f()",
        `  return select("#", (${several})) .. " " .. select("#", ${several}) .. " " .. tostring(${several})`,
        "end",
        "function g()",
        `  return select("#", (${none})) .. " " .. select("#", ${none}) .. " " .. tostring(${none})`,
        "end",
        ...inScene("Several {f()}.", "None {g()}."),
      ),
    );
    expect(errors).toEqual([]);
    expect(output).toBe("Several 1 1 a.\nNone 1 1 nil.\n");
    const all = run(context, lines(...PAIR, "function f()", `  local a, b, c = ${several}`, "  return tostring(a) .. tostring(b) .. tostring(c)", "end", ...inScene("Values {f()}.")));
    expect(all).toEqual({ output: "Values anilnil.\n", errors: [] });
  });

  test("a keyed table field takes one value", (context) => {
    expect(run(context, lines(...PAIR, "function f()", "  local t = { [1] = cycle | pair() end }", "  return tostring(t[1]) .. tostring(t[2])", "end", ...inScene("Fields {f()}.")))).toEqual({
      output: "Fields anil.\n",
      errors: [],
    });
  });
});

describe("the names an alternator's head and arms read, in a closure (round 1, comment 6347276089)", () => {
  test("a value arm reads the parameter the closure captured, not a global of its name", (context) => {
    expect(
      run(context, lines("store x = 99", "function make(x)", "  return function()", "    return cycle | x end", "  end", "end", ...inScene("local g = make(7)", "Value {g()}."))),
    ).toEqual({ output: "Value 7.\n", errors: [] });
  });

  test("a statement arm's call reaches the locals the closure captured", (context) => {
    expect(
      run(context,
        lines(
          "function counter()",
          "  local n = 0",
          "  local function bump() n = n + 1 end",
          "  return function()",
          "    queue",
          "      | bump()",
          "      | bump()",
          "    end",
          "    return n",
          "  end",
          "end",
          ...inScene("local c = counter()", "Value {c()} {c()} {c()}."),
        ),
      ),
    ).toEqual({ output: "Value 1 2 2.\n", errors: [] });
  });

  test("a match's condition reads the captured parameter", (context) => {
    expect(run(context, lines("function make(x)", "  return function()", '    return match x | a = "A" | other = "O" end', "  end", "end", ...inScene('Value {make("a")()}.')))).toEqual({
      output: "Value A.\n",
      errors: [],
    });
  });

  test("an arm reads a local the closure declares before it, not one outside", (context) => {
    expect(
      run(context, lines('store y = "out"', "function make()", "  return function()", '    local y = "in"', "    return cycle | y end", "  end", "end", ...inScene("Value {make()()} {y}."))),
    ).toEqual({ output: "Value in out.\n", errors: [] });
  });

  test.for([
    ["a block's local that ended before it", ["    do local x = 1 end", "    return cycle | x end"]],
    ["another function's parameter", ["    local function identity(x) return x end", "    return cycle | x end"]],
    ["the local its own value declares", ["    local x = cycle | x end", "    return x"]],
    ["a block's local that ended before a match's condition", ["    do local x = 1 end", '    return match x | other = x end']],
  ] as const)("an arm reads the captured parameter, not %s", ([_name, body], context) => {
    expect(run(context, lines("store x = 99", "function make(x)", "  return function()", ...body, "  end", "end", ...inScene("local g = make(7)", "Value {g()}.")))).toEqual({
      output: "Value 7.\n",
      errors: [],
    });
  });

  test("an arm reads the local its statement declares, capturing no outer local of its name", () => {
    const source = lines(
      "function make(y)",
      "  return function()",
      "    return cycle | local y = 3 y end",
      "  end",
      "end",
      ...inScene('local g = make(string.rep("retention-marker", 100))', "Value {g()}."),
    );
    const { story, errorMessages } = internal.makeRuntimeStoryFromSource(source);
    expect(errorMessages).toEqual([]);
    expect(runToEnd(story)).toBe("Value 3.\n");
    expect(story.state.toJson().includes("retention-marker")).toBe(false);
  });

  test.for([
    ["a closure reads an arm's local named as a builtin", ["  return cycle | local math = 3 function() return math end end"], "local g = f()", "Value {g()}.", "Value 3."],
    ["a closure reads an arm's local named as a top-level function", ["  return cycle | local x = 3 function() return x end end"], "local g = f()", "Value {g()}.", "Value 3."],
    ["a call reaches an arm's local named as a builtin", ['  return cycle | local type = function() return "arm" end type(1) end'], "", "Value {f()}.", "Value arm."],
  ] as const)("%s", ([_name, body, setup, line, output], context) => {
    expect(run(context, lines("function x() return 7 end", "function f()", ...body, "end", ...inScene(setup, line)))).toEqual({ output: `${output}\n`, errors: [] });
  });

  test.for([
    ["a value before the arm's last", "    return function() return cycle | y 3 end end"],
    ["a sequential alternator's head", "    return function() return cycle y | 3 end end"],
  ] as const)("%s, which nothing reads, keeps nothing alive in a save", ([_name, body]) => {
    const source = lines("function make(y)", body, "end", ...inScene('local g = make(string.rep("unused-marker", 100))', "Value {g()}."));
    const { story, errorMessages } = internal.makeRuntimeStoryFromSource(source);
    expect(errorMessages).toEqual(_name.includes("head") ? ["A `cycle` takes no value before its first `|`; write its arms as `| ...`"] : []);
    expect(runToEnd(story)).toBe("Value 3.\n");
    expect(story.state.toJson().includes("unused-marker")).toBe(false);
  });

  test.for([
    ["on the arm's line", ["  return cycle |", "    @native function() return 3 end end"]],
    ["on a line of its own", ["  return cycle |", "    @native", "    function() return 3 end end"]],
  ] as const)("an attributed function with no name, %s, is the arm's value", ([_name, body], context) => {
    expect(run(context, lines("function f()", ...body, "end", ...inScene("local g = f()", "Value {type(g)} {g()}.")))).toEqual({ output: "Value function 3.\n", errors: [] });
  });

  test("a local function's arm reads a local of the function around it", (context) => {
    expect(run(context, lines("function outer()", '  local greeting = "hi"', "  local function f()", "    return cycle | greeting end", "  end", "  return f()", "end", ...inScene("Value {outer()}.")))).toEqual({
      output: "Value hi.\n",
      errors: [],
    });
  });
});

describe("a conditional alternator used as a value in a function (I-1284)", () => {
  test("match gives the matching arm's value, and nil where none matches", (context) => {
    const { output, errors } = run(context,
      lines("function f(x)", '  return match x | a = "A" | b = "B" end', "end", ...inScene('1 {f("a")}.', '2 {f("b")}.', '3 {f("z")}.')),
    );
    expect(errors).toEqual([]);
    expect(valuesOf(output)).toEqual(["A", "B", "nil"]);
  });

  test("match's `other` takes what no arm before it matches", (context) => {
    const { output } = run(context, lines("function f(x)", '  return match x | a = "A" | other = "O" end', "end", ...inScene('1 {f("a")}.', '2 {f("z")}.')));
    expect(valuesOf(output)).toEqual(["A", "O"]);
  });

  test("a keyless arm of a match takes a value that holds", (context) => {
    const { output, errors } = run(context, lines("function f(x)", '  return match x | "K" | z = "Z" end', "end", ...inScene('1 {f("a")}.', "2 {f(false)}.")));
    expect(errors).toEqual([]);
    expect(valuesOf(output)).toEqual(["K", "nil"]);
  });

  test("plural, keyed and positional", (context) => {
    const keyed = run(context, lines("function f(n)", '  return plural(n) | one = "apple" | other = "apples" end', "end", ...inScene("1 {f(1)}.", "2 {f(2)}.")));
    const positional = run(context, lines("function f(n)", '  return plural(n) | "apple" | "apples" end', "end", ...inScene("1 {f(1)}.", "2 {f(2)}.")));
    expect(keyed).toEqual({ output: "1 apple.\n2 apples.\n", errors: [] });
    expect(positional).toEqual(keyed);
  });

  test("in a top-level store's value and a scene's local's value, with its condition in its head", (context) => {
    expect(run(context, lines('store s = match "z" | z = 3 end', ...inScene('local v = match "b" | a = 1 | b = 2 end', "Top {v} {s}.")))).toEqual({
      output: "Top 2 3.\n",
      errors: [],
    });
  });

  test("a match whose condition is another alternator", (context) => {
    expect(run(context, lines("function f()", '  return match match("x") | x = "mage" end | mage = 2 end', "end", ...inScene("Value {f()}.")))).toEqual({
      output: "Value 2.\n",
      errors: [],
    });
  });
});

describe("an alternator written as a statement in a function (I-1397)", () => {
  test("the ticket's queue statement runs its arm", (context) => {
    expect(
      run(context, lines("function sequential()", "  local n = 0", "  local function touch() n = 7 end", "  queue", "    | touch()", "  end", "  return n", "end", ...inScene("Queue effect {sequential()}."))),
    ).toEqual({ output: "Queue effect 7.\n", errors: [] });
  });

  test("the ticket's match statement runs its arm", (context) => {
    expect(
      run(context, lines("function conditional()", "  local n = 0", "  local function touch() n = 8 end", '  match "one"', "    | one = touch()", "  end", "  return n", "end", ...inScene("Match effect {conditional()}."))),
    ).toEqual({ output: "Match effect 8.\n", errors: [] });
  });

  test("the ticket's inline queue used as a value runs its arm", (context) => {
    expect(
      run(context, lines("function valued()", "  local n = 0", "  local function touch() n = 9 end", "  local v = queue | touch() end", "  return n", "end", ...inScene("Value effect {valued()}."))),
    ).toEqual({ output: "Value effect 9.\n", errors: [] });
  });

  const statementTrail = (context: RecordingContext, keyword: string, form: "block" | "line") =>
    run(context,
      lines(
        ...TRAIL,
        "function f()",
        ...(form === "block" ? [`  ${keyword}`, '    | add("a")', '    | add("b")', '    | add("c")', "  end"] : [`  ${keyword} | add("a") | add("b") | add("c") end`]),
        "end",
        ...inScene("& f()", "& f()", "& f()", "& f()", "& f()", "Log {trail}."),
      ),
    );
  const TRAILS: [string, (trail: string) => void][] = SEQUENTIAL.map(([keyword, check]) => [
    keyword,
    (trail: string) => check([...trail.padEnd(5, "-")].map((c) => (c === "-" ? "nil" : c))),
  ]);

  test.for(TRAILS)("%s, written on lines of its own, runs one arm per call", ([keyword, check], context) => {
    const { output, errors } = statementTrail(context, keyword, "block");
    expect(errors).toEqual([]);
    check(output.replace(/^Log (.*)\.\n$/, "$1"));
  });

  test.for(TRAILS)("%s, written on one line, runs one arm per call", ([keyword, check], context) => {
    const { output, errors } = statementTrail(context, keyword, "line");
    expect(errors).toEqual([]);
    check(output.replace(/^Log (.*)\.\n$/, "$1"));
  });

  test("an arm runs each of its calls", (context) => {
    expect(run(context, lines(...TRAIL, "function f()", "  cycle", '    | add("a")', '    | add("b") add("x")', "  end", "end", ...inScene("& f()", "& f()", "& f()", "Log {trail}.")))).toEqual({
      output: "Log abxa.\n",
      errors: [],
    });
  });

  test("match runs the matching arm, and nothing where none matches", (context) => {
    expect(
      run(context, lines(...TRAIL, "function f(x)", "  match x", '    | a = add("A")', '    | b = add("B")', "  end", "end", ...inScene('& f("a")', '& f("z")', '& f("b")', "Log {trail}."))),
    ).toEqual({ output: "Log AB.\n", errors: [] });
  });

  test("plural runs its category's arm", (context) => {
    expect(
      run(context, lines(...TRAIL, "function f(n)", "  plural(n)", '    | one = add("1")', '    | other = add("n")', "  end", "end", ...inScene("& f(1)", "& f(3)", "Log {trail}."))),
    ).toEqual({ output: "Log 1n.\n", errors: [] });
  });

  test("in a loop's body, every pass shares the count", (context) => {
    expect(
      run(context, lines(...TRAIL, "function f()", "  for i = 1, 3 do", "    cycle", '      | add("a")', '      | add("b")', "    end", "  end", "end", ...inScene("& f()", "& f()", "Log {trail}."))),
    ).toEqual({ output: "Log ababab.\n", errors: [] });
  });

  test("a scene's `&` statement runs one arm each time the line runs", (context) => {
    const source = lines(
      ...TRAIL,
      "store passes = 0",
      "scene start",
      "  label top",
      "  & passes = passes + 1",
      '  & cycle | add("a") | add("b") end',
      "  if passes < 3 then",
      "    -> top",
      "  end",
      "  Log {trail}.",
      "end",
    );
    const { program } = compileScript(source);
    expect(errorsOf(program)).toEqual([]);
    expect(storyRun(recordedScript(source, context)).beats.map((beat) => beat.text)).toEqual(["Log aba.\n"]);
  });

  test("in a `do` block", (context) => {
    expect(
      run(context, lines(...TRAIL, "function f()", "  do", "    chain", '      | add("a")', '      | add("b")', "    end", "  end", "end", ...inScene("& f()", "& f()", "& f()", "Log {trail}."))),
    ).toEqual({ output: "Log abb.\n", errors: [] });
  });
});

describe("an unread token in an arm (I-1284)", () => {
  const UNREAD = ["Unexpected '!'; did you mean 'not'?", "Expected identifier when parsing expression, got <eof>"];

  test("in a value alternator's arm, reported once", (context) => {
    expect(run(context, lines("function f()", '  local line = cycle | "a" | ! | "b" end', "  return line", "end", ...inScene("Value {f()}."))).errors).toEqual(UNREAD);
  });

  test("in a statement alternator's arm, reported once", (context) => {
    expect(run(context, lines("function f()", "  cycle", "    | !", "  end", "end", ...inScene("& f()"))).errors).toEqual(UNREAD);
  });
});

describe("an exit in an arm of an alternator used as a value", () => {
  const exitErrors = (source: string) => {
    const { program } = compileScript(source);
    return Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d) => d.severity === 1)
      .map((d) => {
        const { start, end } = d.range;
        return `${start.line}:${start.character}-${end.line}:${end.character} ${typeof d.message === "string" ? d.message : d.message.value}`;
      });
  };
  const ARM = (keyword: string) => `cycle | ${keyword === "return" ? "return 5" : keyword} end`;
  const CONTEXTS: [string, (alternator: string) => string][] = [
    ["a concatenation", (alternator) => `    local v = "p" .. (${alternator})`],
    ["a call's arguments", (alternator) => `    local v = tostring(1, ${alternator})`],
    ["a Luau string's interpolation", (alternator) => `    local v = "p{${alternator}}"`],
  ];

  describe.each(["break", "continue", "return"])("`%s`", (keyword) => {
    test.each(CONTEXTS)("in %s is one error at the keyword", (_name, context) => {
      const line = context(ARM(keyword));
      const source = lines("function f()", "  for i = 1, 2 do", line, "  end", "  return 0", "end", ...inScene("Value {f()}."));
      const at = line.indexOf(keyword);
      expect(exitErrors(source)).toEqual([
        `2:${at}-2:${at + keyword.length} \`${keyword}\` cannot leave an arm of an alternator used as a value; write the alternator as a statement`,
      ]);
    });
  });

  test("a statement alternator's arms leave their loop and function as before", (context) => {
    expect(
      run(context,
        lines(
          ...TRAIL,
          "function f()",
          "  for i = 1, 6 do",
          "    cycle",
          "      | add(tostring(i))",
          "      | continue",
          "      | break",
          "    end",
          "  end",
          "  return trail",
          "end",
          "function g()",
          "  cycle | return 1 | return 2 end",
          "  return 0",
          "end",
          ...inScene("Value {f()} {g()} {g()}."),
        ),
      ),
    ).toEqual({ output: "Value 1 1 2.\n", errors: [] });
  });

  test("a loop written in the arm keeps its own break", (context) => {
    expect(
      run(context, lines("function f()", '  return "p" .. (cycle | local n = 0 while true do n = n + 1 if n == 2 then break end end n end)', "end", ...inScene("Value {f()}."))),
    ).toEqual({ output: "Value p2.\n", errors: [] });
  });

  test("a return in a function written in the arm returns from that function", (context) => {
    expect(run(context, lines("function f()", '  return "p" .. (cycle | local function g() return 3 end g() end)', "end", ...inScene("Value {f()}.")))).toEqual({
      output: "Value p3.\n",
      errors: [],
    });
  });

  test.for([
    ["local v = cycle | break end"],
    ["local v = (cycle | break end)"],
    ["local a, b = cycle | break end"],
  ] as const)("the sole value of a local leaves its loop from an arm, with nothing waiting: %s", ([declaration], context) => {
    expect(run(context, lines("function f()", "  local n = 0", "  for i = 1, 3 do", "    n = n + 1", `    ${declaration}`, "  end", "  return n", "end", ...inScene("Value {f()}.")))).toEqual({
      output: "Value 1.\n",
      errors: [],
    });
  });
});

describe("a displayed alternator keeps its behaviour", () => {
  test("in story braces and as a story block", (context) => {
    expect(run(context, lines(...inScene('1 {cycle | "a" | "b" end}.', '2 {queue | "a" end}.', "cycle", "  | A.", "  | B.", "end")))).toEqual({
      output: "1 a.\n2 a.\nA.\n",
      errors: [],
    });
  });

  test("a story match with a keyless arm keeps its line", (context) => {
    expect(run(context, lines(...inScene('Value {match "x" | | x = "m" end}.', 'Then {match "x" | "k" | x = "m" end}.')))).toEqual({
      output: "Value .\nThen k.\n",
      errors: [],
    });
  });

  test.for(["false", "nil"])("a story match on %s that no arm takes after a keyless first arm keeps its line", (condition, context) => {
    expect(run(context, lines(`store c = ${condition}`, ...inScene('Value {match c | "k" | x = "m" end}.', "After.")))).toEqual({ output: "Value .\nAfter.\n", errors: [] });
  });
});

describe("an alternator in Luau code's count is saved and loaded (I-1284)", () => {
  test("a value alternator continues with its second arm after a save taken after the first call", (context) => {
    const source = lines("function f()", '  return cycle | "a" | "b" | "c" end', "end", ...inScene("First {f()}.", "Second {f()}."));
    const { story } = makeRuntimeStoryFromSource(source, context);
    expect(story.Continue()).toBe("First a.\n");
    const saved = story.state.toJson();
    const loaded = makeRuntimeStoryFromSource(source, context).story;
    loaded.state.LoadJson(saved);
    expect(loaded.Continue()).toBe("Second b.\n");
  });

  test("a statement alternator continues with its second arm after a save taken after the first call", (context) => {
    const source = lines(...TRAIL, "function f()", "  cycle", '    | add("a")', '    | add("b")', "  end", "end", ...inScene("& f()", "One {trail}.", "& f()", "Two {trail}."));
    const { story } = makeRuntimeStoryFromSource(source, context);
    expect(story.Continue()).toBe("One a.\n");
    const saved = story.state.toJson();
    const loaded = makeRuntimeStoryFromSource(source, context).story;
    loaded.state.LoadJson(saved);
    expect(loaded.Continue()).toBe("Two ab.\n");
  });
});

describe("an edit to an arm of an alternator in Luau code (I-1284)", () => {
  const SOURCE = lines("function f()", '  local v = cycle | "a" | "b" end', "  return v", "end", "function g()", "  queue", '    | display("x")', "  end", "end", ...inScene("1 {f()}.", "2 {f()}.", "& g()"));

  test.each([
    ["a value arm's text", '"b" end', '"B" end'],
    ["a statement arm's call", 'display("x")', 'display("y")'],
    ["an arm added", '"b" end', '"b" | "c" end'],
  ])("%s compiles incrementally as it does cold", (_name, before, after) => {
    const session = programSession(SOURCE);
    const edited = session.edit(before, after);
    const cold = compileScript(session.text).program.chunks!;
    expect(describeRoot(edited)).toEqual(describeRoot(cold));
    expect(testStory(edited).ContinueMaximally()).toBe(testStory(cold).ContinueMaximally());
  });

  test("the edited arm is the one that runs", () => {
    const session = programSession(SOURCE);
    const edited = session.edit('"b" end', '"B" end');
    expect(testStory(edited).ContinueMaximally()).toBe("1 a.\n2 B.\nx\n");
  });
});
