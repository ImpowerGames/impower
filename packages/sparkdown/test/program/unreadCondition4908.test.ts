import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import { compileScript, recordedScript, storyBeats, type RecordingContext } from "./programHarness";

const script = (body: string): string =>
  `store flag = true\nstore off = false\nscene start\n${body.replace(/^/gm, "  ")}\n  After.\nend\n`;

const instructions = (text: string): string[] => {
  const root = compileScript(text).program.chunks!;
  return root.flowNamed("start")!.arrays.chunks.flatMap((chunk) =>
    [...new BinaryProgramReader(root).instructions(chunk)].map(({ offset }) =>
      describeInstruction(chunk, offset, root.table),
    ),
  );
};

const textOf = (text: string, context: RecordingContext): string[] =>
  storyBeats(recordedScript(text, context)).beats.map((beat) => beat.text.trim());

describe("a condition the compiler cannot read (#4908)", () => {
  it.for<[string, string, string[]]>([
    ["an if", "if flag:\n  Yes.\nelse\n  No.\nend", ["No.", "After."]],
    ["an if with no else", "if then\n  Yes.\nend", ["After."]],
    ["an elseif", "if off then\n  A.\nelseif then\n  B.\nelse\n  C.\nend", ["C.", "After."]],
    ["an elseif in braces", 'A {if off then "a" elseif then "b" else "c"}.', ["A c.", "After."]],
  ])("is false in %s", ([, body, shown], context) => {
    const text = script(body);
    const code = instructions(text);
    expect(code.join(", ")).toMatch(/Const false, JumpIfFalse \d+ flags 2/);
    expect(textOf(text, context)).toEqual(shown);
  });
});

describe("a head the compiler cannot read (#4908)", () => {
  it.for<[string, string, string[]]>([
    ["a plural with no other arm", "plural #\n| 1 => Hello.\nend", ["After."]],
    ["a plural with an other arm", "plural #\n| Hello.\n| Bye.\nend", ["Bye.", "After."]],
    ["a match with no other arm", "match #\n| 1 => Hello.\nend", ["After."]],
    ["a match with an other arm", "match #\n| 1 => Hello.\n| other => Bye.\nend", ["Bye.", "After."]],
    ["a match whose first arm has no name", "match #\n| Hello.\n| other => Bye.\nend", ["Bye.", "After."]],
    ["a match whose arm it cannot read either", "match #\n| 0x => Hello.\n| other => Bye.\nend", ["Bye.", "After."]],
    ["a match that gives a value", "& local x = match() | 1 => 2 | other => 3 end\nX {x}.", ["X 3.", "After."]],
    ["a match in braces", "X {match() | 1 => 2 | other => 3}.", ["X 3.", "After."]],
  ])("is nil in %s", ([, body, shown], context) => {
    const text = script(body);
    const code = instructions(text);
    const jump = code.findIndex((instruction) => instruction.startsWith("JumpIfFalse"));
    const nil = code.indexOf("Const nil");
    expect(nil).toBeGreaterThanOrEqual(0);
    expect(nil).toBeLessThan(jump);
    expect(textOf(text, context)).toEqual(shown);
  });
});

it("takes no arm whose name the compiler cannot read (#4908)", (context) => {
  const text = script("match flag\n| 0x => Hello.\n| other => Bye.\nend");
  expect(textOf(text, context)).toEqual(["Bye.", "After."]);
});

it("takes the value of an if in braces whose first value is missing (#4908)", (context) => {
  const text = script('A {if off then else "c"}.');
  expect(textOf(text, context)).toEqual(["A c.", "After."]);
});

it("shows nothing for an if alone on its line whose missing first value is taken (#4908)", (context) => {
  const text = script('{if flag then else "c"}');
  expect(textOf(text, context)).toEqual(["After."]);
});
