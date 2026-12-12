import { describe, expect, test } from "vitest";
import { compareWithPreSlice, corpusCompiles, type ParityMismatch } from "./luauSyntaxParity";

const compiles = corpusCompiles();

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each case of the VM corpus (I-3385)", () => {
  test("the corpus holds cases", () => {
    expect(compiles.length).toBeGreaterThan(3000);
  });

  test("every case reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: ParityMismatch[] = [];
    for (const compile of compiles) {
      const mismatch = compareWithPreSlice(compile);
      if (mismatch) mismatches.push(mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
  }, 2_400_000);
});
