import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { withShallowerSnippets } from "../luau-conformance/typecheck/shallowerSnippets";
import { compileTyped } from "./compiledTypes";

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, withShallowerSnippets(file, cases));
  },
}));
const { checksOf } = await import("../luau-conformance/typecheck/portedCases");

const URI = "inmemory:///main.sd";
const TESTS = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORTS = join(TESTS, "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /^TypeInfer.*\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}

const INTERNAL_NAME = /\*(blocked|pending-expansion|no-refine|hidden|CYCLE|error-type)|VALUELESS|Internal error/;
const GROUP_LIMIT_MS = 120_000;

function inStrict(text: string): string {
  const written = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!written) return `---\ntypecheck: strict\n---\n${text}`;
  return `---\n${written[1]!.replace(/^typecheck:.*\n?/m, "")}\ntypecheck: strict\n---\n${text.slice(written[0].length)}`;
}

async function internalNamesIn(name: string, text: string): Promise<string[]> {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: inStrict(text), version: 1, languageId: "sparkdown" }] });
  const { program } = await compileTyped(compiler, URI);
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ range, message }) => `${name} ${range.start.line}: ${typeof message === "string" ? message : message.value}`)
    .filter((message) => INTERNAL_NAME.test(message) || message.includes(String.fromCharCode(1)));
}

const scripts = new Map<string, string[]>();
for (const path of (readdirSync(TESTS, { recursive: true }) as string[]).filter((f) => f.endsWith(".sd")).sort()) {
  const folder = dirname(path).split(sep).join("/");
  scripts.set(folder, [...(scripts.get(folder) ?? []), path]);
}

describe("no type warning shows a name that only Luau's checker uses (I-914)", () => {
  test("the scripts and the snippets are found", () => {
    expect([...scripts.values()].flat().length).toBeGreaterThan(500);
    expect([...ports.values()].flat().length).toBeGreaterThan(1500);
  });

  test.each([...scripts])(
    "in the scripts of %s",
    async (_folder, paths) => {
      const found: string[] = [];
      for (const path of paths) found.push(...(await internalNamesIn(path, readFileSync(join(TESTS, path), "utf8").replace(/\r/g, ""))));
      expect(found).toEqual([]);
    },
    GROUP_LIMIT_MS,
  );

  test.each([...ports])(
    "in the snippets of %s, each written in a scene",
    async (_file, cases) => {
      const found: string[] = [];
      for (const ported of cases) {
        for (const { source } of checksOf(ported)) found.push(...(await internalNamesIn(ported.name, `scene start\n${source}\nend\n`)));
      }
      expect(found).toEqual([]);
    },
    GROUP_LIMIT_MS,
  );
});
