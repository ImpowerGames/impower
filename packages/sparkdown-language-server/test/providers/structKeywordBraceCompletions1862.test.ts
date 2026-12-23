import { describe, expect, test } from "vitest";
import { completeAt } from "./braceCompletionHarness";

const program = {
  context: {
    style: { base: { $type: "style", $name: "base" } },
    animation: {
      $default: {
        $type: "animation",
        $name: "$default",
        target: { $type: "layer", $name: "self" },
        keyframes: [],
        timing: { delay: 0, duration: 0, easing: "ease" },
      },
    },
  },
} as any;

const labelsAt = (source: string) =>
  completeAt(source, program).map((item) => String(item.label));

describe("provider · completion on struct keyword headers", () => {
  test.each([
    ["layout title in menu |", ["as"]],
    ["layout title in menu as base |", []],
    ["component card(title) |", ["as"]],
    ["component card(title) as box |", []],
    ["screen menu |", []],
  ])("`%s` offers %j", (header, offered) => {
    expect(labelsAt(`${header}\n`)).toEqual(offered);
  });

  test("the parent position after `as` does not offer `{`", () => {
    const labels = labelsAt("layout title as |\n");
    expect(labels).not.toContain("{");
  });

  test("a body line does not offer `{`", () => {
    expect(labelsAt("define style.panel {\n  |\n}\n")).not.toContain("{");
  });
});

describe("provider · completion inside a struct keyword brace body", () => {
  test("an animation's root property", () => {
    expect(labelsAt("define animation.fade {\n  tim|\n}\n")).toContain("timing");
  });

  test("an animation's nested timing property", () => {
    expect(labelsAt("define animation.fade {\n  timing { dur| }\n}\n")).toContain("duration");
  });

  test("a property on the brace's own line offers what a body line offers", () => {
    const expected = labelsAt("define animation.fade {\n  tim|\n}\n");
    expect(labelsAt("define animation.fade { tim| }\n").sort()).toEqual([...expected].sort());
  });
});
