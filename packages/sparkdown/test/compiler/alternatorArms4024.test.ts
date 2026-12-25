import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { textOf } from "../luau-conformance/flowBodies";
import { compileScript, errorsOf, MAIN_URI, programCompiler, programSession } from "../program/programHarness";
import { programListing } from "../programListing";
import { compileTyped } from "../typecheck/compiledTypes";

const scene = (body: readonly string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end"];

describe("a local of an arm in braces, below the arm (I-4024)", () => {
  test("is an unknown name to the editor's check, as an `if`'s is below the `if`", async () => {
    const unknown = async (...body: string[]) => {
      const { compiler } = programCompiler({ [MAIN_URI]: textOf(scene([...body, "& local below = a", "After {a} {below}."])) });
      const { program } = await compileTyped(compiler, MAIN_URI);
      return (program.diagnostics?.[MAIN_URI] ?? [])
        .map(({ range, message }) => `${range.start.line - body.length}:${range.start.character} ${typeof message === "string" ? message : message.value}`)
        .filter((line) => /named|Unknown/.test(line));
    };
    const belowIf = await unknown("if true then", "  & local a = 1", "  Shown {a}.", "end");
    expect(belowIf).toEqual(["1:18 Unknown global 'a'; consider assigning to it first"]);
    expect(await unknown("Shown {cycle | local a = 1 a | 2 end}.")).toEqual(belowIf);
  });
});

describe("a `|` after an `until` condition (I-4024)", () => {
  test.each([
    ["that begins its line", ["repeat", "  Shown.", "until x | y"]],
    ["on its loop's line", ["& repeat x = true until x | y"]],
  ])("%s, outside an alternator, is an error and no text", (_name, loop) => {
    const { program } = compileScript(textOf(["store x = true", "store y = true", ...scene([...loop, "After."])]));
    expect(errorsOf(program).map(([, message]) => message)).toContain("Expected identifier when parsing expression, got '|'");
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
  ])("is reported as in a function's body: %s", (body) => {
    const expected = inBody(body);
    expect(expected).not.toEqual([]);
    expect(inArm(body)).toEqual(expected);
  });

  test("names the next arm's `|` where that is what follows", () => {
    expect(inBraces("local n = 0 repeat n = n + 1 until n ==")).toEqual(["Expected identifier when parsing expression, got '|'"]);
  });
});

describe("an edit in an arm (I-4024)", () => {
  const body = [
    "store a = 5",
    "function f(x)",
    "  local kept = x",
    "  return cycle | local a = 1 (function() return a + kept end)() | match x | 1 => kept | other => 2 end end",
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
  ];

  test.each(EDITS)("%s: the incremental compile agrees with a cold one, and so does taking it back", (_name, before, after) => {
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
