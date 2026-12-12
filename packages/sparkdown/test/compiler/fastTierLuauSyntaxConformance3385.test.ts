import { describe, expect, test } from "vitest";
import { compareWithPreSlice, conformanceCompiles, type ParityMismatch } from "./luauSyntaxParity";

const compiles = conformanceCompiles();

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each compile of officialErrorList and expectLuauSyntax (I-3385)", () => {
  test("the inputs hold the compiles of every conformance file", () => {
    expect(new Set(compiles.map((c) => c.name.split(" #")[0])).size).toBe(32);
    expect(compiles.length).toBeGreaterThan(6000);
  });

  test("every compile reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: ParityMismatch[] = [];
    let syntax = 0;
    for (const compile of compiles) {
      const result = compareWithPreSlice(compile);
      syntax += result.syntax;
      if (result.mismatch) mismatches.push(result.mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
    expect(syntax).toBeGreaterThan(2000);
  }, 2_400_000);
});
