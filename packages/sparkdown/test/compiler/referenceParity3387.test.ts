import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { conformanceCompiles, corpusCompiles, type BaselineCompile } from "./luauSyntaxParity";

const describeProgram = (program: SparkProgram | undefined): string[] => {
  const lines: string[] = [];
  for (const [uri, list] of Object.entries(program?.diagnostics ?? {})) {
    for (const d of list) {
      const message = (typeof d.message === "string" ? d.message : d.message.value).replace(/\*([a-z]+)-\d+\*/g, "*$1-#*");
      const code = d.origin === "references" ? "" : (d.code ?? "");
      lines.push(
        `D ${uri} ${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${d.severity} ${d.origin} ${code} ${message} ${JSON.stringify(d.data ?? null)} ${JSON.stringify(d.relatedInformation ?? null)}`,
      );
    }
  }
  for (const [uri, ranges] of Object.entries(program?.colorAnnotations ?? {})) {
    for (const r of ranges) lines.push(`C ${uri} ${r.start.line}:${r.start.character}-${r.end.line}:${r.end.character}`);
  }
  return lines.sort();
};

const quietly = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const compiled = (compile: BaselineCompile, legacy: boolean): string[] => {
  const compiler = new SparkdownCompiler();
  (compiler as unknown as { _legacyReferences: boolean })._legacyReferences = legacy;
  compiler.configure({
    ...(compile.config ?? {}),
    files: compile.files.map(([uri, name, ext, languageId, version, text]) => ({ uri, type: "script", name, ext, text, version, languageId })),
  } as never);
  try {
    return describeProgram(quietly(() => compiler.compile({ textDocument: { uri: compile.entry } }).program));
  } catch (error) {
    return [`threw ${(error as Error).message}`];
  }
};

const fixtureCompile = (): BaselineCompile => {
  const root = "file:///proj/";
  const files = [...buildPreviewFixture().files]
    .filter(([path]) => path.endsWith(".sd"))
    .map(([path, text]) => [`${root}${path}`, path.slice(path.lastIndexOf("/") + 1, -3), "sd", "sparkdown", 1, text] as BaselineCompile["files"][number]);
  return { name: "fixture", files, entry: `${root}main.sd` };
};

const mismatchesOf = (compiles: readonly BaselineCompile[]) => {
  const mismatches: { name: string; onlyLegacy: string[]; onlyValidator: string[] }[] = [];
  let references = 0;
  for (const compile of compiles) {
    const legacy = compiled(compile, true);
    const current = compiled(compile, false);
    references += current.filter((line) => line.includes(" references ")).length;
    const onlyLegacy = legacy.filter((line) => !current.includes(line));
    const onlyValidator = current.filter((line) => !legacy.includes(line));
    if (onlyLegacy.length > 0 || onlyValidator.length > 0 || legacy.length !== current.length) {
      mismatches.push({ name: compile.name, onlyLegacy: onlyLegacy.slice(0, 4), onlyValidator: onlyValidator.slice(0, 4) });
    }
  }
  return { mismatches, references };
};

describe("the reference validator reports what the legacy reference pass reported (#3387)", () => {
  test("on the fixture", () => {
    const { mismatches, references } = mismatchesOf([fixtureCompile()]);
    expect(mismatches).toEqual([]);
    expect(references).toBeGreaterThan(0);
  });

  test("on every case of the VM corpus and every Luau conformance compile", () => {
    const { mismatches, references } = mismatchesOf([...corpusCompiles(), ...conformanceCompiles()]);
    expect(mismatches, JSON.stringify(mismatches.slice(0, 8), null, 1)).toEqual([]);
    expect(references).toBeGreaterThan(100);
  }, 2_400_000);
});
