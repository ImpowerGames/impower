import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { recordedScript, storyBeats } from "../program/programHarness";

const script = (lines: string[]) =>
  [
    'store x = "Hi"',
    "scene start",
    ...[...lines, "After."].map((line) => `  ${line}`),
    "end",
    "",
  ].join("\n");

const beats = (lines: string[], context: RecordingContext) =>
  storyBeats(recordedScript(script(lines), context)).beats.map((b) => [
    b.text,
    b.tags,
  ]);

describe("a display line that starts with an interpolation", () => {
  const cases: [string, [string, string[]][]][] = [
    ["{x} there # t", [["Hi there\n", ["t"]]]],
    ["{x} there# t", [["Hi there\n", ["t"]]]],
    ["{x} # t", [["Hi\n", ["t"]]]],
    ["{x}# t", [["Hi\n", ["t"]]]],
    ["{x} there", [["Hi there\n", []]]],
    ["{x}", [["Hi\n", []]]],
  ];
  for (const [line, expected] of cases) {
    test(`is one beat with its own tags: ${line}`, (context) => {
      expect(beats([line], context)).toEqual([...expected, ["After.\n", []]]);
    });
  }
});

describe("a line that starts with an interpolation shows as plain text would", () => {
  const cases: string[][] = [
    ["{x} {x} there # t"],
    ["{x}{x}"],
    ["{x} ..   more"],
    ["{x} ..", ".. there # t"],
    ["{x} .. # t", ".. there"],
    ["{x} > there # t"],
    ["{x} there > # t"],
    ["{x} there // a note"],
    ["  {x} there # t"],
  ];
  for (const lines of cases) {
    test(JSON.stringify(lines), (context) => {
      const plain = lines.map((line) => line.replace(/\{x\}/g, "Hi"));
      expect(beats(lines, context)).toEqual(beats(plain, context));
    });
  }
});
