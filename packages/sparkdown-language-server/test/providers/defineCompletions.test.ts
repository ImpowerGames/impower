import { describe, expect, test } from "vitest";
import { complete, labelsAt } from "./completionHarness";

const program = {
  context: {
    character: { $default: {} },
    animation: { $default: {} },
    image: { hero: { $type: "image", $name: "hero" } },
  },
} as any;

describe("provider · define completions (D2)", () => {
  test("offers engine type names after `as`", () => {
    const labels = labelsAt(`define foo as @0\n`, { program });
    expect(labels).toContain("character");
    expect(labels).toContain("animation");
  });

  test("does not throw inside a structural struct body", () => {
    const source = `layout s {
  playfield {
    backdrop {
      @0
    }
  }
}
`;
    expect(() =>
      complete(source, { program }),
    ).not.toThrow();
  });

  test("does not throw on a struct scalar value", () => {
    const source = `define style.box {
  background_color = "@0"
}
`;
    expect(() =>
      complete(source, { program }),
    ).not.toThrow();
  });
});
