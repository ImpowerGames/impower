import { describe, expect, test } from "vitest";
import { compareWithBaseline, readBaseline, type BaselineMismatch } from "./luauSyntaxBaseline";

const { inline } = readBaseline();

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each compile of officialErrorList and expectLuauSyntax (I-3385)", () => {
  test("the baseline holds the compiles of every conformance file", () => {
    expect(new Set(inline.map((c) => c.name.split(" #")[0])).size).toBe(32);
    expect(inline.length).toBeGreaterThan(6000);
  });

  test("every compile reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: BaselineMismatch[] = [];
    for (const compile of inline) {
      const mismatch = compareWithBaseline(compile, compile);
      if (mismatch) mismatches.push(mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
  }, 1_800_000);
});
