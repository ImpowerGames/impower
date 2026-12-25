import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const PACKAGES = fileURLToPath(new URL("../../../", import.meta.url));
const VALUE_IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^;"]*?\sfrom\s+)?"([^"]+)"/gm;
const SOLVER = /typecheck\/(bridge\/SparkdownTypechecker|luau\/(Frontend|Constraint\w+|TypeChecker2|NonStrictTypeChecker|Subtyping|Unifier2))\.ts$/;

function fileOf(specifier: string, from: string): string | undefined {
  const shared = /^@impower\/(.+)$/.exec(specifier);
  if (!shared && !specifier.startsWith(".")) return undefined;
  const base = shared ? resolve(PACKAGES, shared[1]!) : resolve(dirname(from), specifier);
  return [`${base}.ts`, resolve(base, "index.ts"), base].find((path) => path.endsWith(".ts") && existsSync(path));
}

function importedBy(entry: string): string[] {
  const queue = [resolve(PACKAGES, entry)];
  const seen = new Set(queue);
  for (const file of queue) {
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(VALUE_IMPORT)) {
      const next = fileOf(specifier!, file);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].map((file) => relative(PACKAGES, file).split(sep).join("/"));
}

test.each([
  ["the compiler worker", "sparkdown/src/worker/sparkdown.worker.ts"],
  ["the language server", "sparkdown-language-server/src/sparkdown-language-server.ts"],
])("%s imports one type checker, Luau's own (I-914)", (_, entry) => {
  const files = importedBy(entry);
  expect(files).toContain("sparkdown/src/analysis-backend/wasm-adapter.ts");
  expect(files).toContain("sparkdown/src/compiler/typecheck/bridge/SparkdownAnalysis.ts");
  expect(files.filter((file) => SOLVER.test(file))).toEqual([]);
});

test("the search finds the solver from the class that runs it (I-914)", () => {
  const files = importedBy("sparkdown/src/compiler/typecheck/bridge/SparkdownTypechecker.ts");
  expect(files.filter((file) => SOLVER.test(file)).length).toBeGreaterThan(8);
});
