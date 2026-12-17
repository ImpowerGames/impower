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
    ["far = 1", "far", 1],
  ])("%s lowers to a number", (line, key, expected) => {
    const { fade, messages } = compile(`  ${line}`);
    expect(messages).toEqual([]);
    expect(fade?.[key]).toBe(expected);
  });

  test("a number in a nested table and a list reads the same", () => {
    const { fade, messages } = compile(`  timing {\n    iterations = math.huge\n  }\n  steps {\n    Infinity\n    0/0\n  }`);
    expect(messages).toEqual([]);
    expect(fade?.timing?.iterations).toBe(Infinity);
    expect(fade?.steps).toEqual([Infinity, NaN]);
  });

  test("a reference to another define still lowers to a reference", () => {
    const { fade, messages } = compile(`  target = layer.self`);
    expect(messages).toEqual([]);
    expect(fade?.target).toEqual({ $type: "layer", $name: "self" });
  });

  test("an expression that is not a constant number reports a diagnostic", () => {
    const { fade, messages } = compile(`  odd = 1 + "a"`);
    expect(fade?.odd).toBeUndefined();
    expect(messages.length).toBeGreaterThan(0);
  });
});
