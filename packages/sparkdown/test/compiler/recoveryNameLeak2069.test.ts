import { describe, expect, test, vi } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import {
  compileScript,
  MAIN_URI,
  programSession,
  recordedScript,
  warningsOf,
  type RecordingContext,
} from "../program/programHarness";
import { messageOf } from "./luauSyntaxReadings";
import { inPositionOrder, officialErrorList } from "./officialSyntax";
import { coded } from "../reportText";
import { isUnresolved } from "../missingNames";

const RECOVERY_NAME = "%error-id%";

function errorsWithRanges(program: SparkProgram): string[] {
  return inPositionOrder(
    (program.diagnostics?.[MAIN_URI] ?? [])
      .filter((d) => d.severity === 1)
      .map(({ range: { start, end }, ...d }) =>
        `${start.line}:${start.character}-${end.line}:${end.character} ${messageOf(d as never)}`,
      ),
  );
}

function holdsRecoveryName(program: SparkProgram): boolean {
  const seen = new WeakSet<object>();
  const text = JSON.stringify(program, (_key, value) => {
    if (typeof value !== "object" || value === null) return value;
    if (seen.has(value)) return undefined;
    seen.add(value);
    return value instanceof Map ? [...value] : value;
  });
  return text.includes(RECOVERY_NAME);
}

function compileQuietly(text: string) {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { program } = compileScript(text);
    return { program, logged: logged.mock.calls.map((call) => call.map(String).join(" ")) };
  } finally {
    logged.mockRestore();
  }
}

function play(text: string, context: RecordingContext) {
  const story = recordedScript(text, context);
  const errors: string[] = [];
  story.onError = (message: string) => errors.push(message);
  return { text: story.ContinueMaximally(), errors };
}

const STORY = "scene start\n  : got {run()}\n  done\nend\n";
const inRun = (...lines: string[]) =>
  ["function run()", "  local t = { a = 1 }", ...lines.map((line) => `  ${line}`), "  return t.a", "end", ""].join("\n");

const FORMS: [form: string, luau: string, output: string][] = [
  ["a call with no method name", inRun("t:()"), "got 1\n"],
  ["a call of a table with no method name", inRun("t:{ 1 }"), "got 1\n"],
  ["a call of a string with no method name", inRun("t:'x'"), "got 1\n"],
  ["a call with no field name", inRun("t.()"), "got 1\n"],
  ["a call with no method name as a value", inRun("local v = t:()", "t.a = v.a + 1"), "got 2\n"],
  ["a write to no field", inRun("t. = 5"), "got 1\n"],
  ["a compound write to no field", inRun("t. += 5"), "got 1\n"],
  ["a write to a named target beside no field", inRun("t.a, t. = 3, 4"), "got 3\n"],
  ["an index after no field name", inRun("t.a = t.['a'] + 1"), "got 2\n"],
  ["a method function with no name", inRun("function t:", "end"), "got 1\n"],
  ["a local with no name", inRun("local = 5", "local = 6"), "got 1\n"],
  ["a local function with no name", inRun("local function ()", "end"), "got 1\n"],
  ["a numeric loop with no variable", inRun("for = 1, 2 do", "  t.a = t.a + 1", "end"), "got 3\n"],
  ["a generic loop with no first variable", inRun("for , v in pairs({ 5, 6 }) do", "  t.a = t.a + v", "end"), "got 12\n"],
  ["a parameter with no name", "function pick(a, , b)\n  return b\nend\nfunction run()\n  return pick(1, 2, 3)\nend\n", "got 3\n"],
  ["two parameters with no name", "function pick(, )\n  return 1\nend\nfunction run()\n  return pick(2, 3)\nend\n", "got 1\n"],
];

const HELD: [kind: string, declaration: string, read: string, output: string][] = [
  ["a store", "store held = { x = 1 }\n", "held.x", "got 1\n"],
  ["a const", "const held = 5\n", "held", "got 5\n"],
  ["a store that is false", "store held = false\n", "tostring(held)", "got false\n"],
  ["a const that is false", "const held = false\n", "tostring(held)", "got false\n"],
  ["a define", "define held {\n  x = 1\n}\n", "held.x", "got 1\n"],
  ["a function", "function held()\n  return 7\nend\n", "held()", "got 7\n"],
];

function expectOnlyMissingMethodName(text: string): void {
  const { program } = compileQuietly(text);
  expect(errorsWithRanges(program).map((error) => error.slice(error.indexOf(" ") + 1))).toEqual([
    expect.stringMatching(/^Expected identifier when parsing method name, got /),
  ]);
  expect(!!program.chunks).toBe(true);
  expect(holdsRecoveryName(program)).toBe(false);
}

describe("a name the author left out (I-2069)", () => {
  test.for(FORMS)("%s is Luau's syntax error alone, and the story runs", ([, luau, output], context) => {
    const text = `${luau}${STORY}`;
    const { program, logged } = compileQuietly(text);
    expect(errorsWithRanges(program)).toEqual(officialErrorList(luau));
    expect(holdsRecoveryName(program)).toBe(false);
    expect(logged).toEqual([]);
    expect(play(text, context)).toEqual({ text: output, errors: [] });
  });

  test.for<[ending: string, luau: string]>([
    ["a colon", "function greet:\nend\n"],
    ["a dot", "function greet.\nend\n"],
    ["a colon before a call", "function greet:\n  print(1)\nend\n"],
  ])("a function header ending in %s defines the function it names", ([, luau], context) => {
    const text = `${luau}scene start\n  & greet()\n  : hi\n  done\nend\n`;
    const { program, logged } = compileQuietly(text);
    expect(errorsWithRanges(program)).toEqual(officialErrorList(luau));
    expect(warningsOf(program).filter(([, message]) => isUnresolved(message))).toEqual([]);
    expect(holdsRecoveryName(program)).toBe(false);
    expect(logged).toEqual([]);
    expect(play(text, context)).toEqual({ text: "hi\n", errors: [] });
  });

  const heldStory = (luau: string, read: string) => `${luau}scene start\n  : got {${read}}\n  done\nend\n`;

  test.for(HELD)("a function header with no method name leaves %s of its receiver's name as it is", ([, declaration, read, output], context) => {
    const text = heldStory(`${declaration}function held:\nend\n`, read);
    expectOnlyMissingMethodName(text);
    expect(play(text, context)).toEqual({ text: output, errors: [] });
  });

  test.for(HELD)("a function header with no method name leaves %s written after it as it is", ([, declaration, read, output], context) => {
    const text = heldStory(`function held:\nend\n${declaration}`, read);
    expectOnlyMissingMethodName(text);
    expect(play(text, context)).toEqual({ text: output, errors: [] });
  });

  test("an unknown name beside a cut-short header is still reported", () => {
    const { program } = compileQuietly("function greet:\nend\nstore other = { missing }\nscene start\n  & greet()\n  : got {absent}\n  done\nend\n");
    expect(warningsOf(program).filter(([, message]) => isUnresolved(message))).toEqual([
      [2, coded("unresolved-variable", { name: "missing" })],
      [5, coded("unresolved-variable", { name: "absent" })],
    ]);
  });

  test("a method name on the line after its colon still names the method", (context) => {
    const text = "store t = { a = 1 }\nfunction t:\n  go()\n  return self.a + 1\nend\nscene start\n  : got {t:go()}\n  done\nend\n";
    expect(errorsWithRanges(compileQuietly(text).program)).toEqual([]);
    expect(play(text, context)).toEqual({ text: "got 2\n", errors: [] });
  });

  test.for<[kind: string, header: string]>([
    ["on a single line", "function greet:go()"],
    ["with its method on the next line", "function greet:\n  go()"],
  ])("a complete header %s still fails on a receiver that does not exist", ([, header], context) => {
    const luau = `function run()\n  ${header}\n  end\n  return 1\nend\n`;
    expect(officialErrorList(luau)).toEqual([]);
    const text = `${luau}${STORY}`;
    expect(errorsWithRanges(compileQuietly(text).program)).toEqual([]);
    expect(play(text, context).errors).toEqual([expect.stringContaining("attempt to index nil with 'go'")]);
  });

  test("a store with no name declares nothing", (context) => {
    const text = "store = 5\nstore = 6\nstore t = { steps: { 1 } }\nstore u = t:()\nscene start\n  : hi\n  done\nend\n";
    const { program, logged } = compileQuietly(text);
    expect(errorsWithRanges(program)).toEqual(officialErrorList(text.slice(0, text.indexOf("scene")).replace(/^store/gm, "local")));
    expect(holdsRecoveryName(program)).toBe(false);
    expect(logged).toEqual([]);
    expect(play(text, context)).toEqual({ text: "hi\n", errors: [] });
  });

  test("a synth's table field written with `:` keeps the program", (context) => {
    const text = "define synth.chime {\n  arpeggio: { steps: { { tone: 0, level: 1 } } }\n}\nscene start\n  : hi\n  done\nend\n";
    const { program, logged } = compileQuietly(text);
    expect(errorsWithRanges(program)).toContain("1:21-1:22 Expected identifier when parsing method name, got '{'");
    expect(holdsRecoveryName(program)).toBe(false);
    expect(logged).toEqual([]);
    expect(play(text, context)).toEqual({ text: "hi\n", errors: [] });
  });

  test("typing and completing a header reports what a fresh compile reports", () => {
    const session = programSession("function greet()\nend\nscene start\n  & greet()\n  : hi\n  done\nend\n");
    for (const [before, after] of [
      ["greet()\nend", "greet:\nend"],
      ["function greet:\nend\n", "function greet:\nend\nfunction greet()\nend\n"],
      ["function greet()\nend\n", ""],
      ["greet:\nend", "greet:go()\nend"],
      ["function greet:go", "store greet = {}\nfunction greet:go"],
    ] as const) {
      session.edit(before, after);
      const cold = compileQuietly(session.text).program;
      expect(session.program.diagnostics?.[MAIN_URI]).toEqual(cold.diagnostics?.[MAIN_URI]);
      expect(holdsRecoveryName(session.program)).toBe(false);
    }
  });
});
