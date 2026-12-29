import { describe, expect, test } from "vitest";
import { SparkdownTypechecker } from "../../src/compiler/typecheck/bridge/SparkdownTypechecker";
import { Mode } from "../../src/compiler/typecheck/luau/Module";
import { testCompiler } from "../engineUnderTest";
import { play, textOf } from "../luau-conformance/flowBodies";
import { compileScript, errorsOf, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { programListing } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { parseSource } from "./grammarSnapshot";
import { wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";
import { reportText } from "../reportText";

const scene = (body: readonly string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end"];

const unknownIn = async (body: readonly string[]) => {
  const text = textOf(scene(body));
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const typed = await compileTyped(compiler, MAIN_URI);
  const reported = ({ program }: { program: SparkProgram }) =>
    (program.diagnostics?.[MAIN_URI] ?? [])
      .map(({ range, code, data, message }) => `${range.start.line}:${range.start.character} ${reportText({ code, message, data })}`)
      .filter((line) => /variable named|Unknown/.test(line));
  return { plain: reported(compileScript(text)), typed: reported(typed) };
};

const unknownAt = (...places: string[]) => {
  const reports = places.map((place) => `${place} Cannot find variable named \`a\``);
  return { plain: reports, typed: reports };
};

describe("a local of an arm in braces, below the arm (I-4024, I-4807)", () => {
  test("is an unknown name to the editor's check, as an `if`'s is below the `if`", async () => {
    const unknown = async (...body: string[]) => {
      const { compiler } = programCompiler({ [MAIN_URI]: textOf(scene([...body, "& local below = a", "After {a} {below}."])) });
      const { program } = await compileTyped(compiler, MAIN_URI);
      return (program.diagnostics?.[MAIN_URI] ?? [])
        .map(({ range, code, data, message }) => `${range.start.line - body.length}:${range.start.character} ${reportText({ code, message, data })}`)
        .filter((line) => /named|Unknown/.test(line));
    };
    const belowIf = await unknown("if true then", "  & local a = 1", "  Shown {a}.", "end");
    const places = ["1:18", "2:9"];
    expect(belowIf).toEqual(places.map((place) => `${place} Cannot find variable named \`a\``));
    expect(await unknown("Shown {cycle | local a = 1 a | 2 end}.")).toEqual(belowIf);
  });

  test.each<[string, string[], string[]]>([
    ["a sequential alternator", ["Shown {queue | local a = 1 a | 2 end}.", "After {a}."], ["2:9"]],
    ["a conditional alternator", ["Shown {match 1 | 1 => local a = 1 a | other => 2 end}.", "After {a}."], ["2:9"]],
    ["the same line, between two alternators", ["Shown {cycle | local a = 1 a | 2 end} {a} {queue | local a = 3 a | 4 end}."], ["1:41"]],
    ["an alternator in an arm", ["Shown {cycle | cycle | local a = 1 a | 2 end | 3 end}.", "After {a}."], ["2:9"]],
    ["an alternator in a call", ["Shown {tostring(cycle | local a = 1 a | 2 end)}.", "After {a}."], ["2:9"]],
    ["a line of an `if`", ["if true then", "  Shown {cycle | local a = 1 a | 2 end}.", "  In {a}.", "end", "After {a}."], ["3:8", "5:9"]],
    ["a line of a story alternator's arm", ["cycle", "| Shown {cycle | local a = 1 a | 2 end}.", "  In {a}.", "end", "After {a}."], ["3:8", "5:9"]],
    ["an option's text", ["choose", "  + Pick {cycle | local a = 1 a | 2 end}.", "    In {a}.", "end", "After {a}."], ["3:10", "5:9"]],
    ["an alternator of a function in braces", ["Shown {(function() return cycle | local a = 1 a | 2 end end)()}.", "After {a}."], ["2:9"]],
    ["a branch below", ["Shown {cycle | local a = 1 a | 2 end}.", "branch b", "  In {a}.", "end"], ["3:8"]],
  ])("is an unknown name past %s, with and without the type check", async (_name, body, places) => {
    expect(await unknownIn(body)).toEqual(unknownAt(...places));
  });
});

describe("a name in and around an alternator in braces (I-4807)", () => {
  const ALTERNATORS: [string, string][] = [
    ["sequential", "cycle | local a = a + 1 a | 2 end"],
    ["conditional", "match 1 | 1 => local a = a + 1 a | other => 2 end"],
  ];

  test.for(ALTERNATORS)("reads the arm's local inside a %s one and the scene's outside it", ([, alternator], context) => {
    const lines = scene(["local a = 5", `Shown {${alternator}} {a}.`, "Between {a}.", "local a = 8", "After {a}."]);
    expect(play(lines, context)).toEqual({ texts: ["Shown 6 5.", "Between 5.", "After 8."], errors: [] });
  });

  test.for(ALTERNATORS)("reads the store above a scene's first local, past a %s one", ([, alternator], context) => {
    const lines = ["store a = 2", ...scene([`Shown {${alternator}} {a}.`, "local a = 8", "After {a}."])];
    expect(play(lines, context)).toEqual({ texts: ["Shown 3 2.", "After 8."], errors: [] });
  });

  const SHOWN = "Shown {cycle | local a = 1 a | 2 end}.";

  test.each<[string, string[], string[]]>([
    ["the scene's own", ["local a = 5", SHOWN, "local a = 8", "After {a}."], ["a", "a~2", "a~1"]],
    ["those of the `if` around it", ["if true then", "  local a = 5", `  ${SHOWN}`, "  local a = 8", "end"], ["a", "a~2", "a~1"]],
    ["those of the loop around it", ["for i = 1, 2 do", "  local a = 5", `  ${SHOWN}`, "end"], ["a", "a~1"]],
    ["those of the blocks around it", ["do", "  local a = 5", "  do", "    local a = 6", `    ${SHOWN}`, "  end", "end"], ["a", "a~1", "a~2"]],
    ["those of the story alternator's arm around it", ["cycle", "| One.", "  & local a = 5", `  ${SHOWN}`, "end"], ["a", "a~1"]],
    ["those of the option around it", ["choose", "  + Pick.", "    & local a = 5", `    ${SHOWN}`, "end"], ["a", "a~1"]],
  ])("numbers an arm's local after %s", (_name, body, expected) => {
    const { program } = compileScript(textOf(scene(body)));
    const written = programListing(program.chunks!).flatMap((line) => line.match(/SetVar (a\S*)/)?.[1] ?? []);
    expect(written).toEqual(expected);
  });

  test("leaves a function's own local in braces out of the scene's numbers", () => {
    const { program } = compileScript(textOf(["store a = 3", ...scene(["Shown {(function() return cycle | local a = 1 a | 2 end end)()} {a}."])]));
    expect(programListing(program.chunks!).join("|")).not.toMatch(/a~/);
  });
});

describe("an edit of a local in braces (I-4807)", () => {
  const text = textOf(
    scene([
      "First.",
      "Shown {cycle | local a = 1 a | 2 end}.",
      "if true then",
      "  Inner {queue | local b = 1 b | 2 end} and {b}.",
      "  Next {a}.",
      "end",
      "local a = 7",
      "After {a} {b}.",
      "Last {cycle | a | 3 end}.",
    ]),
  );
  const reported = (program: SparkProgram) =>
    (program.diagnostics?.[MAIN_URI] ?? []).map(({ range, message }) => `${range.start.line}:${range.start.character} ${message}`).sort();

  test.each<[string, [string, string][]]>([
    ["removed and written again", [["local a = 1 a", "1"], ["cycle | 1", "cycle | local a = 1 a"]]],
    ["removed and written again in an `if`", [["local b = 1 b", "1"], ["queue | 1", "queue | local b = 1 b"]]],
    ["renamed to one of the scene's", [["local b = 1 b", "local a = 1 a"]]],
    ["added below the scene's own", [["cycle | a | 3", "cycle | local a = 4 a | 3"]]],
    ["below a new local of the scene", [["First.", "First.\n  local a = 3"]]],
    ["on a line whose text changes", [["Shown", "Shown so"], ["Inner", "Inner words"]]],
    ["on a line that stays, in an `if` that changes below and above it", [["Next", "Nexts"], ["if true", "if 1 > 0"], ["Nexts", "Next"]]],
    ["whose brace is unclosed and closed again", [["2 end}.\n  if", "2 end.\n  if"], ["2 end.\n  if", "2 end}.\n  if"]]],
  ])("%s compiles as a cold compile does", (_name, edits) => {
    const session = programSession(text);
    for (const [before, after] of edits) {
      const root = session.edit(before, after);
      const cold = compileScript(session.text).program;
      expect(programListing(root)).toEqual(programListing(cold.chunks!));
      expect(reported(session.program)).toEqual(reported(cold));
    }
  });
});

describe("a `|` after an `until` condition (I-4024)", () => {
  test.each([
    ["that begins its line", ["repeat", "  Shown.", "until x | y"], "Nothing can follow the condition of `until` on its line. Write `| y` on the next line."],
    ["after an `&`", ["& repeat x = true until x | y"], "Expected identifier when parsing expression, got '|'"],
  ])("%s, outside an alternator, is an error and no text", (_name, loop, message) => {
    const { program } = compileScript(textOf(["store x = true", "store y = true", ...scene([...loop, "After."])]));
    const messages = errorsOf(program).map(([, message]) => message);
    expect(messages).toContain(message);
    expect(messages.join()).not.toMatch(/unclosed-|is missing its/);
    expect(programListing(program.chunks!).join("|")).not.toContain("| y");
  });
});

describe("a `|` or text after the condition of a story line's block (I-4024)", () => {
  const INCOMPLETE = "Incomplete statement: expected assignment or a function call";
  const AFTER_UNTIL = (text: string) => `Nothing can follow the condition of \`until\` on its line. Write \`${text}\` on the next line.`;
  const DO = "Expected 'do' when parsing while loop, got '|'";
  const THEN = ["Expected 'then' when parsing if statement, got '|'", INCOMPLETE, "Expected identifier when parsing expression, got 'then'"];
  test.each([
    ["`until`, then text", ["repeat", "  Shown.", "until x Then this."], [AFTER_UNTIL("Then this.")], ["Shown"]],
    ["`until`, then text with a `|`", ["repeat", "  Shown.", "until x Then | this."], [AFTER_UNTIL("Then | this.")], ["Shown"]],
    ["`while` over lines", ["while x | y do", "  Shown.", "  & x = false", "end"], [DO, INCOMPLETE], []],
    ["`if` over lines", ["if x | y then", "  Shown.", "end"], THEN, ["Shown"]],
    ["`match` with two values", ["match x y", "  | true => Shown.", "  | false => No.", "end"], ["`match` opens a block here, and only a value can follow it on its line. To show this line as text, write `\\match x y`."], ["Shown", "No."]],
  ])("%s", (_name, block, messages, texts) => {
    const { program } = compileScript(textOf(["store x = true", "store y = true", ...scene([...block, "After."])]));
    expect(errorsOf(program).map(([, message]) => message.split("\n")[0])).toEqual(messages);
    const listing = programListing(program.chunks!).join("|");
    expect(["Shown", "No.", "Then", "this", "too", "| y"].filter((text) => listing.includes(text))).toEqual(texts);
  });
});

describe("the head of a `match` that holds more than its condition (I-4024)", () => {
  test.each([
    ["in braces", scene(["Shown {match 1 2 | 1 => 'a' | other => 'b' end}."])],
    ["in braces in an arm", scene(["Shown {cycle | match 1 2 | 1 => 'a' | other => 'b' end | 2 end}."])],
    ["returned", ["function f()", "  return match 1 2 | 1 => 'a' | other => 'b' end", "end", ...scene(["Shown {f()}."])]],
    ["in a local of a scene", scene(["local v = match 1 2 | 1 => 'a' | other => 'b' end", "Shown {v}."])],
  ])("is an error, %s", (_name, lines) => {
    expect(errorsOf(compileScript(textOf(lines)).program).map(([, message]) => message)).toEqual(["Expected the end of the expression, got '2'"]);
  });
});

describe("a mistake in a statement of an arm (I-4024)", () => {
  const messages = (lines: readonly string[]) => errorsOf(compileScript(textOf([...lines, ...scene(["Shown."])])).program).map(([, message]) => message);
  const inBody = (body: string) => messages(["function f()", `  ${body}`, "end"]);
  const inArm = (body: string) => messages(["function f()", `  return cycle | ${body} end`, "end"]);
  const inBraces = (body: string) => errorsOf(compileScript(textOf(scene([`Shown {cycle | ${body} | 2 end}.`]))).program).map(([, message]) => message);

  test.each([
    "local a = 1 :: number | 3",
    "local n = 0 repeat n = n + 1 until n :: 3",
    "local n = 0 repeat n = n + 1 until n == +",
    "local n = 0 repeat n = n + 1 until n ==",
    "local n = 0 repeat n = n + 1 until",
    "local n = 0 while n < do n = n + 1 end",
    "break",
    "if true then continue end",
    "local g = function() break end",
    "local a = ...",
    "local a = cycle | ... | 2 end",
  ])("is reported as in a function's body: %s", (body) => {
    const expected = inBody(body);
    expect(expected).not.toEqual([]);
    expect(inArm(body)).toEqual(expected);
  });

  test.each([
    ["return", "if true then return 1 local a = 2 end", "then"],
    ["break", "while true do break local a = 2 end", "do"],
    ["continue", "for i = 1, 2 do continue local a = 2 end", "do"],
  ])("is reported as in a function's body: a statement after a `%s` in a block", (_keyword, body, opener) => {
    const expectedAfter = (before: string) => [
      `Expected 'end' (to close '${opener}' at column ${before.length + body.indexOf(` ${opener} `) + 2}), got 'local'`,
      "Expected <eof>, got 'end'",
    ];
    expect(inBody(body)).toEqual(expectedAfter("  "));
    expect(messages(["function f()", `  cycle | ${body} | local b = 1 end`, "end"])).toEqual(expectedAfter("  cycle | "));
  });

  test("takes `...` in an arm from the function around the alternator", () => {
    const OUTSIDE_VARARG = "Cannot use '...' outside of a vararg function";
    const inFunction = (parameters: string, body: string) => messages([`function f(${parameters})`, `  ${body}`, "end"]);
    expect(inFunction("", "return cycle | ... 2 | 3 end")).toEqual([OUTSIDE_VARARG]);
    expect(inFunction("...", "return cycle | local a = ... a | 3 end")).toEqual([]);
    expect(inFunction("...", "return cycle | (function() local a = ... return a end)() | 3 end")).toEqual([OUTSIDE_VARARG]);
    expect(inFunction("", "return cycle | (function(...) local a = ... return a end)(1) | 3 end")).toEqual([]);
  });

  test("names the next arm's `|` where that is what follows", () => {
    expect(inBraces("local a = 1 +")).toEqual(["Expected identifier when parsing expression, got '|'"]);
  });

  const MISREAD = "Unexpected '!'; did you mean 'not'?";
  test.each([
    ["local a = 1 !", MISREAD],
    ["local n = 0 repeat n = n + 1 until n == 2 n !", "Expected identifier when parsing expression, got '!'"],
  ])("names a character that Luau cannot read, not the statement before it: %s", (body, message) => {
    for (const found of [inArm(body), inBraces(body)]) {
      expect(found).toContain(message);
      expect(found.join()).not.toMatch(/got '(local|repeat)'/);
    }
  });

  test("tells only the mistake of an assignment that ends its arm", () => {
    expect(inArm("local a = 1 a = 2 !")).toEqual(["Expected identifier when parsing expression, got '!'"]);
    expect(inArm("local a = 1 a = 2")).toEqual(["Expected the end of the expression, got '='"]);
  });

  const OUTSIDE = (keyword: string) => `${keyword} statement must be inside a loop`;
  test.each(["break", "continue"])("tells once that a `%s` with no loop around the alternator leaves none", (keyword) => {
    const inFunction = (...body: string[]) => messages(["function f()", ...body, "end"]);
    expect(inBraces(keyword)).toEqual([OUTSIDE(keyword)]);
    expect(inFunction(`  cycle | ${keyword} | local a = 1 end`)).toEqual([OUTSIDE(keyword)]);
    expect(inFunction(`  local a = cycle | ${keyword} | 2 end`)).toEqual([OUTSIDE(keyword)]);
    expect(inFunction(`  return 1 + (cycle | ${keyword} | 2 end)`)).toEqual([OUTSIDE(keyword)]);
    expect(inFunction(`  cycle | cycle | ${keyword} | local a = 1 end | local a = 1 end`)).toEqual([OUTSIDE(keyword)]);
    expect(inFunction("  for i = 1, 2 do", `    cycle | ${keyword} | local a = 1 end`, "  end")).toEqual([]);
    expect(inFunction(`  cycle | for i = 1, 2 do ${keyword} end | local a = 1 end`)).toEqual([]);
  });
});

describe("the locals of an alternator's part that stops at the error limit (I-4024)", () => {
  const STOPPED = `function(leaked) local x = 1 ${Array.from({ length: 120 }, () => "+").join(" ")} end`;
  const capturedIn = (...body: string[]) => {
    const { program } = compileScript(textOf(["store leaked = 99", "function f()", ...body, "end", ...scene(["Shown {f()}."])]));
    expect(errorsOf(program).map(([, message]) => message)).toContain("Reached error limit (100)");
    return programListing(program.chunks!).filter((line) => /^(VarPtr|MakeClosure) /.test(line));
  };

  test("end with a condition, for a closure below the alternator", () => {
    expect(
      capturedIn(`  local a = match (${STOPPED}) | 1 => 2 end`, "  local g = function() return leaked end", "  return g()"),
    ).toEqual(["MakeClosure 0/0"]);
  });

  test("end with a condition, for the type checker", () => {
    const text = textOf(["function f()", `  local a = match (${STOPPED}) | 1 => 2 end`, "  return leaked", "end"]);
    const checker = new SparkdownTypechecker();
    checker.beginCompile([]);
    const found = checker.checkDocument(MAIN_URI, text, parseSource(text), Mode.Strict).map((diagnostic) => wordedText(diagnostic));
    expect(found).toContain("Unknown global 'leaked'; consider assigning to it first");
  });

  test("end with their part, and the parts before it keep theirs", () => {
    const arm = `local kept = 1 local h = ${STOPPED} local k = function() return kept + leaked end k()`;
    expect(capturedIn(`  return cycle | ${arm} | 2 end`)).toEqual(["VarPtr kept", "MakeClosure 1/0"]);
  });

  test("end with the arm when the part is read to its end", (context) => {
    const lines = ["store b = 5", "function f()", "  local v = cycle | local b = 1 b + 1 | 2 end", "  return v + b", "end", ...scene(["Shown {f()}."])];
    expect(play(lines, context)).toEqual({ texts: ["Shown 7."], errors: [] });
  });
});

describe("an edit in an arm (I-4024)", () => {
  const body = [
    "store a = 5",
    "function f(x)",
    "  local kept = x",
    "  return cycle | local a = 1 (function() return a + kept end)() | match x | 1 => kept | other => 2 end end",
    "end",
    "function g()",
    "  cycle | break | local n = 1 end",
    "end",
    "scene start",
    "  & local outer = { get = function() return 8 end }",
    "  Shown {cycle | local a = 1 (function() return a end)() | 2 end}.",
    "  & local v = cycle | outer:get() | 2 end",
    "  After {a} {v} {f(1)} {f(1)}.",
    "end",
    "",
  ].join("\n");

  const EDITS: [name: string, before: string, after: string][] = [
    ["renames the local a closure reads", "Shown {cycle | local a = 1", "Shown {cycle | local b = 1"],
    ["changes the local's value", "Shown {cycle | local a = 1", "Shown {cycle | local a = 12"],
    ["adds a local named as a library", "return a + kept end)()", "return a + kept end)() + math.abs(-3)"],
    ["adds a statement", "| outer:get()", "| local math = { abs = outer.get } math.abs(1)"],
    ["changes an inner arm", "| 1 => kept", "| 1 => kept + a"],
    ["removes the local the arm calls a method of", "  & local outer = { get = function() return 8 end }\n", ""],
    ["renames the local above the arm", "local kept = x", "local held = x"],
    ["puts a loop around an arm that leaves it", "  cycle | break | local n = 1 end", "  for i = 1, 2 do cycle | break | local n = 1 end end"],
  ];

  const agreesAfter = (body: string, before: string, after: string) => {
    const session = programSession(body);
    const cold = (text: string) => compileScript(text).program;
    const agrees = () => {
      const fresh = cold(session.text);
      expect(programListing(session.program.chunks!)).toEqual(programListing(fresh.chunks!));
      expect(session.program.diagnostics).toEqual(fresh.diagnostics);
    };
    session.edit(before, after);
    agrees();
    if (after) {
      session.edit(after, before);
      agrees();
      expect(session.text).toBe(body);
    }
  };

  test.each(EDITS)("%s: the incremental compile agrees with a cold one, and so does taking it back", (_name, before, after) => {
    agreesAfter(body, before, after);
  });

  const LOOPS = [
    "store z = 5",
    "function f(n)",
    "  local first = 1",
    "  do",
    "    local opened = n",
    "    repeat local z = true until z local one = z",
    "    local between = 0",
    "    repeat local math = true until math local two = math.abs(-3)",
    "    local three = function() return z end",
    "    first = first + one + two + three()",
    "    local closed = 0",
    "  end",
    "  local last = 2",
    "  return cycle | repeat local z = true until z == true (function() return z + first + last end)() | 2 end",
    "end",
    "scene start",
    "  & local kept = 1",
    "  if kept then",
    "    & local early = 3",
    "    Shown {cycle | repeat local z = true until z math.abs(-z) | 2 end}.",
    "    Between the two.",
    "    Shown {cycle | repeat local math = true until math == true (function() return math.abs(-4) end)() | 2 end}.",
    "    & local v = cycle | repeat local z = true until z == true (function() return z end)() | 2 end",
    "    & local below = function() return z end",
    "    Below {below()} {v} {f(1)}.",
    "    & local late = 3",
    "  end",
    "  After the block.",
    "end",
    "",
  ];

  test("a name read after an `until` condition on its line is the outer one", (context) => {
    expect(play(LOOPS, context)).toEqual({ texts: ["Shown 5.", "Between the two.", "Shown 4.", "Below 5 5 21.", "After the block."], errors: [] });
  });

  test.each([
    ["above the store", "store z = 5", "store y = 1\nstore z = 5"],
    ["above the block of a function", "local first = 1", "local first = 12"],
    ["at the start of the block", "local opened = n", "local opened = n + 1"],
    ["between two loops", "local between = 0", "local between = 10"],
    ["at the end of the block", "local closed = 0", "local closed = 10"],
    ["between the block and an arm", "local last = 2", "local last = 23"],
    ["above a block of the scene", "local kept = 1", "local kept = 12"],
    ["at the start of the scene's block", "local early = 3", "local early = 34"],
    ["between two lines with arms", "Between the two.", "Between them."],
    ["at the end of the scene's block", "local late = 3", "local late = 34"],
    ["below the block", "After the block.", "After."],
    ["that adds a local of the loop's name above it", "local opened = n", "local z = n"],
    ["that adds a local of the loop's name between two lines", "    Between the two.", "    & local z = 9"],
    ["that removes the line between two loops", "    local between = 0\n", ""],
  ] as [name: string, before: string, after: string][])("an edit %s ends each loop's local with its `until` condition, as a cold compile does", (_name, before, after) => {
    agreesAfter(LOOPS.join("\n"), before, after);
  });

  test("lowers again only its line and the lines beside it", () => {
    const compiler = testCompiler();
    const uri = MAIN_URI;
    compiler.configure({ files: [{ uri, type: "script", name: "main", ext: "sd", text: body, version: 1, languageId: "sparkdown" }] } as never);
    compiler.compile({ textDocument: { uri } });
    const line = body.split("\n").findIndex((text) => text.includes("Shown"));
    const character = body.split("\n")[line]!.indexOf("a = 1") + 4;
    compiler.updateDocument({
      textDocument: { uri, version: 2 },
      contentChanges: [{ range: { start: { line, character }, end: { line, character: character + 1 } }, text: "9" }],
    });
    compiler.compile({ textDocument: { uri } });
    const { topLevelAt, loweredAt } = compiler.documents.memoStats(uri)!;
    const now = compiler.documents.get(uri)!.getText();
    const linesAt = (offsets: readonly number[]) => offsets.map((at) => now.slice(at, now.indexOf("\n", at)).trim());
    expect({ topLevel: linesAt(topLevelAt), nested: linesAt(loweredAt) }).toEqual({
      topLevel: [
        "& local outer = { get = function() return 8 end }",
        "Shown {cycle | local a = 9 (function() return a end)() | 2 end}.",
        "& local v = cycle | outer:get() | 2 end",
      ],
      nested: ["return a end)() | 2 end}."],
    });
  });
});
