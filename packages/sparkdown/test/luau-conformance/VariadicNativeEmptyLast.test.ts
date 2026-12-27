import { beforeAll, describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import type { RecordingContext } from "../corpus/recordedStory";
import { runConformanceSource } from "./conformanceTestHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

function run(expr: string, context: RecordingContext): { text: string; errors: string[] } {
  const source = [
    "function g0()",
    "end",
    "function g2()",
    "  return 7, 9",
    "end",
    "function run()",
    `  return ${expr}`,
    "end",
    "scene start",
    "  Got {run()}.",
    "end",
  ].join("\n");
  const ctx = makeRuntimeStoryFromSource(source, context);
  const errors: string[] = [];
  ctx.story.onError = (m: string) => errors.push(m);
  const text = ctx.story.ContinueMaximally();
  return { text, errors };
}

describe("variadic pure builtin with a no-value last argument", () => {
  test.for<[string, string]>([
    ["math.max(2, g0())", "Got 2.\n"],
    ["math.min(3, g0())", "Got 3.\n"],
    ["math.max(2, g2())", "Got 9.\n"],
    ["bit32.band(6, g0())", "Got 6.\n"],
    ["bit32.band()", "Got 4294967295.\n"],
  ])("%s", ([expr, expected], context) => {
    const { text, errors } = run(expr, context);
    expect(errors).toEqual([]);
    expect(text).toBe(expected);
  });

  test.for<[string, string]>([
    ["math.max()", "missing argument #1 to 'max' (number expected)"],
    ["math.min()", "missing argument #1 to 'min' (number expected)"],
    ["math.atan()", "missing argument #1 to 'atan' (number expected)"],
    ["math.max(g0())", "missing argument #1 to 'max' (number expected)"],
    ["math.abs(g0())", "missing argument #1 to 'abs' (number expected)"],
    ["bit32.extract(8, g0())", "missing argument #2 to 'extract' (number expected)"],
    ["bit32.replace(8, 0, g0())", "missing argument #3 to 'replace' (number expected)"],
  ])("%s raises", ([expr, message], context) => {
    const { errors } = run(expr, context);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
  });

  test.for<[string, string]>([
    ["math.max(g0(), 2)", "invalid argument #1 to 'max' (number expected, got nil)"],
    ["math.max(1, g0(), 2)", "invalid argument #2 to 'max' (number expected, got nil)"],
    ["bit32.band(g0(), 1)", "invalid argument #1 to 'band' (number expected, got nil)"],
    ["string.char(g0(), 65)", "invalid argument #1 to 'char' (number expected, got nil)"],
  ])("%s raises", ([expr, message], context) => {
    const snippet = `local function g0() end\nlocal v = ${expr}`;
    expect(vm(snippet)).toMatchObject({ status: "runtime-error", error: `main:2: ${message}` });
    const result = runConformanceSource(snippet, context);
    expect(result.returnedOK).toBe(false);
    expect(result.errorMessages).toHaveLength(1);
  });

  test.for<[string, string | null]>([
    [
      "(function() local f = math.max; return f() end)()",
      "missing argument #1 to 'max' (number expected)",
    ],
    ["(function() local f = math.max; return f(2, g0()) end)()", null],
  ])("%s", ([expr, message], context) => {
    const { text, errors } = run(expr, context);
    if (message === null) {
      expect(errors).toEqual([]);
      expect(text).toBe("Got 2.\n");
    } else {
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(message);
    }
  });

  test("pcall(math.max) fails", (context) => {
    const { text, errors } = run("(pcall(math.max))", context);
    expect(errors).toEqual([]);
    expect(text).toBe("Got false.\n");
  });

  test.for<[string, string]>([
    ["math.max", "max"],
    ["math.abs", "abs"],
  ])("pcall(%s) fails naming '%s'", ([fn, short], context) => {
    const { text, errors } = run(`select(2, pcall(${fn}))`, context);
    expect(errors).toEqual([]);
    expect(text).toBe(`Got missing argument #1 to '${short}' (number expected).\n`);
  });
});
