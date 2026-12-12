import { describe, expect, test } from "vitest";
import { compareWithBaseline, corpusCompiles, readBaseline, type BaselineMismatch } from "./luauSyntaxBaseline";

const { corpus } = readBaseline();
const compiles = corpusCompiles();

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each case of the VM corpus (I-3385)", () => {
  test("the baseline holds every case", () => {
    expect(compiles.map((c) => c.name).filter((name) => !corpus[name])).toEqual([]);
    expect(compiles.length).toBe(Object.keys(corpus).length);
  });

  test("every case reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: BaselineMismatch[] = [];
    for (const compile of compiles) {
      const mismatch = compareWithBaseline(compile, corpus[compile.name]);
      if (mismatch) mismatches.push(mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
  }, 1_800_000);
});
