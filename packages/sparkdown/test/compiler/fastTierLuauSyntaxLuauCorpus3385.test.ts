import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { withShallowerSnippets } from "../luau-conformance/typecheck/shallowerSnippets";
import { corpusInputs } from "./luauCorpus";
import { capturePortSnippets } from "./luauPortCapture";
import { compareWithPreSlice, luauCorpusCompile, type ParityMismatch } from "./luauSyntaxParity";

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, withShallowerSnippets(file, cases));
  },
}));
const PORTS = join(dirname(fileURLToPath(import.meta.url)), "..", "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}
const capture = await capturePortSnippets();
const INPUTS = corpusInputs(ports, capture.snippets);
describe("the fast tier reports the Luau syntax errors validateTypes reported, for each input of the Luau corpus (I-3385)", () => {
  test("the corpus holds inputs", () => {
    expect(INPUTS.length).toBeGreaterThan(1000);
  });

  test("every input reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: ParityMismatch[] = [];
    let syntax = 0;
    for (const input of INPUTS) {
      const result = compareWithPreSlice(luauCorpusCompile(input.name, input.text));
      syntax += result.syntax;
      if (result.mismatch) mismatches.push(result.mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
    expect(syntax).toBeGreaterThan(50);
  }, 2_400_000);
});
