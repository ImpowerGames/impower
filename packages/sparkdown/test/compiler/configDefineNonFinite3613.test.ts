import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

function compile(body: string) {
  const text = `define animation.fade {\n${body}\n}\n\nscene start\n  The end.\nend\n`;
  const { program } = compileScript(text);
  const messages = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
  return { fade: (program.context as any)?.animation?.fade, messages };
}

describe("non-finite and computed numbers in a config define", () => {
  test.each([
    ["far = Infinity", "far", Infinity],
    ["odd = NaN", "odd", NaN],
    ["far = math.huge", "far", Infinity],
    ["near = -math.huge", "near", -Infinity],
    ["near = -Infinity", "near", -Infinity],
    ["odd = 0/0", "odd", NaN],
    ["half = 1/2", "half", 0.5],
    ["span = (2 + 3) * 4", "span", 20],
    ["gap = 5 - 8", "gap", -3],
    ["whole = 7 // 2", "whole", 3],
    ["wrap = -7 % 3", "wrap", 2],
    ["area = 2 ^ 10", "area", 1024],
    ["turn = math.pi", "turn", Math.PI],
    ["full = math.tau", "full", Math.PI * 2],
    ["odd = math.nan", "odd", NaN],
    ["far = 1", "far", 1],
  ])("%s lowers to a number", (line, key, expected) => {
    const { fade, messages } = compile(`  declare ${line}`);
    expect(messages).toEqual([]);
    expect(fade?.[key]).toBe(expected);
  });

  test("a number in a nested table and a list reads the same", () => {
    const { fade, messages } = compile(`  timing {\n    iterations = math.huge\n  }\n  declare steps {\n    Infinity\n    0/0\n  }`);
    expect(messages).toEqual([]);
    expect(fade?.timing?.iterations).toBe(Infinity);
    expect(fade?.steps).toEqual([Infinity, NaN]);
  });

  test("a reference to another define still lowers to a reference", () => {
    const { fade, messages } = compile(`  target = layer.self`);
    expect(messages).toEqual([]);
    expect(fade?.target).toEqual({ $type: "layer", $name: "self" });
  });

  test.each(['odd = 1 + "a"', "odd = x + 1", "odd = -layer.self", "odd = math.abs(-1)", "odd = math.abs", "odd = -math.inf"])(
    "%s is not a constant number and reports a diagnostic",
    (line) => {
      const { fade, messages } = compile(`  declare ${line}`);
      expect(fade?.odd).toBeUndefined();
      expect(messages).toContain("Initial value must be a number, string, boolean, or reference");
    },
  );
});

describe("numbers in a style define", () => {
  function compileStyle(body: string) {
    const text = `override style.card {\n${body}\n}\n\nscene start\n  The end.\nend\n`;
    const { program } = compileScript(text);
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    return { card: (program.context as any)?.style?.card, messages };
  }

  test("a signed number keeps its written text", () => {
    const { card, messages } = compileStyle("  margin = -4\n  opacity = 0.50");
    expect(messages).toEqual([]);
    expect(card?.margin).toBe("-4");
    expect(card?.opacity).toBe("0.50");
  });

  test.each(["width = 1 + 2", "width = 1/2"])("%s is not a style value and reports a diagnostic", (line) => {
    const { card, messages } = compileStyle(`  ${line}`);
    expect(card?.width).toBeUndefined();
    expect(messages).toContain("Initial value must be a number, string, boolean, or reference");
  });
});
