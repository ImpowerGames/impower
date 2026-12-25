import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { bundleRuntimeHarness, type BundledRuntimeHarness } from "./bundledRuntimeHarness";

let bundle: BundledRuntimeHarness;

beforeAll(async () => {
  bundle = await bundleRuntimeHarness();
}, 120_000);

afterAll(() => {
  bundle?.remove();
});

const run = (lines: string[]) => {
  const { story, errorMessages } = bundle.harness.makeRuntimeStoryFromSource(
    [...lines, ""].join("\n"),
  );
  expect(errorMessages).toEqual([]);
  const errors: string[] = [];
  story.onError = (m: string) => errors.push(m);
  const text = story.ContinueMaximally().trim();
  return { text, errors };
};

describe("a function value in the bundled runtime", () => {
  test("the bundle renames the function value class, as the game's does", () => {
    expect(bundle.text).toMatch(/class _SymbolValue\b/);
  });

  test("table.sort calls a named comparator, which reports its own error", () => {
    const { errors } = run([
      "store items = {3, 1, 2}",
      "function compare(a, b)",
      '  error("bad compare")',
      "end",
      "function sort_items()",
      "  table.sort(items, compare)",
      "end",
      "scene start",
      "  {sort_items()}",
      "end",
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("table.sort: comparator threw: bad compare");
    expect(errors[0]).not.toContain("function expected");
  });

  test("table.sort orders by a named comparator", () => {
    const { text, errors } = run([
      "store items = {3, 1, 2}",
      "function greater(a, b)",
      "  return a > b",
      "end",
      "function sorted()",
      "  table.sort(items, greater)",
      '  return table.concat(items, ",")',
      "end",
      "scene start",
      "  {sorted()}",
      "end",
    ]);
    expect(errors).toEqual([]);
    expect(text).toBe("3,2,1");
  });

  test("type and tostring report a named function as a function", () => {
    const { text, errors } = run([
      "function f()",
      "  return 1",
      "end",
      "function describe()",
      "  local g = f",
      '  return type(f) .. " " .. type(g) .. " " .. tostring(f)',
      "end",
      "scene start",
      "  {describe()}",
      "end",
    ]);
    expect(errors).toEqual([]);
    expect(text).toBe("function function function: f");
  });

  test("string.gsub takes a named function as its replacement", () => {
    const { text, errors } = run([
      "function shout(s)",
      "  return string.upper(s)",
      "end",
      "function replaced()",
      '  return (string.gsub("abc", "b", shout))',
      "end",
      "scene start",
      "  {replaced()}",
      "end",
    ]);
    expect(errors).toEqual([]);
    expect(text).toBe("aBc");
  });
});
