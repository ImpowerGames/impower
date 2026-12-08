import { describe, expect, test } from "vitest";
import { processLuauEscapes } from "../../src/compiler/utils/stringLiteralValue";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";

const bs = String.fromCharCode(92);
const UNICODE_SPACES = [0xa0, 0x2003, 0x3000, 0x2028, 0xfeff].map((c) => String.fromCharCode(c));

const run = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, output: ctx.story.ContinueMaximally() };
};

describe("processLuauEscapes z escape", () => {
  test.each(UNICODE_SPACES)("keeps U+%s after the escape", (space) => {
    expect(processLuauEscapes("a" + bs + "z" + space + "b")).toBe("a" + space + "b");
  });

  test("skips a space and every control from tab through carriage return", () => {
    expect(processLuauEscapes("a" + bs + "z \t\n\v\f\r b")).toBe("ab");
  });

  test("stops at the first Unicode space after ASCII whitespace", () => {
    expect(processLuauEscapes("a" + bs + "z \n" + UNICODE_SPACES[0] + " b")).toBe("a" + UNICODE_SPACES[0] + " b");
  });
});

describe("compiled strings keep a Unicode space after the z escape", () => {
  const nbsp = UNICODE_SPACES[0]!;

  test("a quoted string in a story line's interpolation", (context) => {
    const { errors, output } = run(`scene start\n  Value is {"a${bs}z${nbsp}b"}\nend\n`, context);
    expect(errors).toEqual([]);
    expect(output).toBe(`Value is a${nbsp}b\n`);
  });

  test("an interpolated string's text", (context) => {
    const { errors, output } = run("scene start\n  Value is {`a" + bs + "z" + nbsp + "b{1}`}\nend\n", context);
    expect(errors).toEqual([]);
    expect(output).toBe(`Value is a${nbsp}b1\n`);
  });

  test("a print", (context) => {
    const { output } = run(`scene start\n  & print("a${bs}z${nbsp}b")\nend\n`, context);
    expect(output).toContain(`a${nbsp}b`);
  });
});
