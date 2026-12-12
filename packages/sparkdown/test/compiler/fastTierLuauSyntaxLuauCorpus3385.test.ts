import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { corpusInputs } from "./luauCorpus";
import { capturePortSnippets } from "./luauPortCapture";
import { compareWithBaseline, luauCorpusCompile, readBaseline, type BaselineMismatch } from "./luauSyntaxBaseline";

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, cases);
  },
}));
const PORTS = join(dirname(fileURLToPath(import.meta.url)), "..", "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /^TypeInfer.*\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}
const capture = await capturePortSnippets();
const INPUTS = corpusInputs(ports, capture.snippets);
const { luauCorpus } = readBaseline();

describe("the fast tier reports the Luau syntax errors validateTypes reported, for each input of the Luau corpus (I-3385)", () => {
  test("the baseline holds every input", () => {
    expect(INPUTS.map((input) => input.name).filter((name) => !luauCorpus[name])).toEqual([]);
    expect(INPUTS.length).toBe(Object.keys(luauCorpus).length);
  });

  test("every input reports the same syntax errors from the fast tier, none from validateTypes, and the same diagnostics", () => {
    const mismatches: BaselineMismatch[] = [];
    for (const input of INPUTS) {
      const mismatch = compareWithBaseline(luauCorpusCompile(input.name, input.text), luauCorpus[input.name]);
      if (mismatch) mismatches.push(mismatch);
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 12), null, 1)).toEqual([]);
  }, 1_800_000);
});
