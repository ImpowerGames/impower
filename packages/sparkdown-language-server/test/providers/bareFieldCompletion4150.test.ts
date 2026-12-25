import { describe, expect, test } from "vitest";
import { completeAt } from "./braceCompletionHarness";

const program = { context: { morph: { $default: {} } } } as any;

const labelsAt = (source: string) => completeAt(source, program).map((item) => String(item.label));

const timing = (...lines: string[]) => `define morph.blink {\n  timing {\n${lines.map((line) => `    ${line}\n`).join("")}  }\n}\n`;

describe("completions around a field's name alone on its line (I-4150)", () => {
  test("the line below it offers the other fields", () => {
    expect(labelsAt(timing("easing", "|"))).toEqual(expect.arrayContaining(["duration", "delay"]));
    expect(labelsAt(timing("easing", "d|"))).toEqual(expect.arrayContaining(["duration", "delay"]));
    expect(labelsAt(timing("easing", "|", "duration = 1"))).toContain("delay");
  });

  test("the name itself keeps its own suggestion", () => {
    expect(labelsAt(timing("duration = 1", "eas|"))).toContain("easing");
    expect(labelsAt(timing("easing|", "duration = 1"))).toContain("easing");
  });

  test("a comma after it opens the next field", () => {
    expect(labelsAt("define morph.blink {\n  timing { easing, | }\n}\n")).toContain("duration");
  });
});
