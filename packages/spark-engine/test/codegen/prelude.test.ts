import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { typeDiagnosticsIn } from "@impower/sparkdown/src/typecheck/typeDiagnostics";
import { compileTyped } from "@impower/sparkdown/test/typecheck/compiledTypes";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "../../src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";

const BUILTINS_DIR = resolve(
  __dirname,
  "../../../sparkdown/src/compiler/builtins",
);
const SOURCE = readFileSync(resolve(BUILTINS_DIR, "builtins.sd"), "utf8");
const URI = "inmemory:///main.sd";

function compilerOf(source: string, optionals?: typeof DEFAULT_OPTIONAL_DEFINITIONS): SparkdownCompiler {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    definitions: { builtins: {} as any, ...(optionals ? { optionals } : {}) },
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${source}\nscene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  return compiler;
}

function diagnose(optionals?: typeof DEFAULT_OPTIONAL_DEFINITIONS): any[] {
  const { program } = compilerOf(SOURCE, optionals).compile({ textDocument: { uri: URI } });
  return (program as any).diagnostics?.[URI] ?? [];
}

async function typeWarnings(source: string): Promise<string[]> {
  const { program } = await compileTyped(compilerOf(source), URI);
  const lines = source.split("\n");
  return Object.values(typeDiagnosticsIn(program.diagnostics))
    .flat()
    .map(({ range, message }) => `${lines[range.start.line]!.trim()} -- ${typeof message === "string" ? message : message.value}`);
}

describe("builtins prelude", () => {
  test("builtins.sd compiles with no errors", () => {
    const errors = diagnose().filter((d) => d?.severity === 1);
    if (errors.length) {
      console.log("ERRORS:", JSON.stringify(errors.slice(0, 8), null, 2));
    }
    expect(errors.length, "compile errors in builtins.sd").toBe(0);
  });

  test("builtins.sd compiles with no type warnings", { timeout: 60_000 }, async () => {
    expect(await typeWarnings(SOURCE)).toEqual([]);
  });

  test("a wrong annotation in builtins.sd is a type warning", { timeout: 60_000 }, async () => {
    const written = '  avatar: string | Picture = ""';
    expect(SOURCE).toContain(written);
    expect(await typeWarnings(SOURCE.replace(written, '  avatar: number = ""'))).toEqual([
      "avatar: number = \"\" -- Expected this to be 'number', but got 'string'",
    ]);
  });

  test("every property builtins.sd sets is declared by its type or marked with `declare`", () => {
    const flagged = diagnose(DEFAULT_OPTIONAL_DEFINITIONS).filter(
      (d) => d?.code === "unknown-property" || d?.code === "redundant-declare",
    );
    expect(flagged.map((d) => d.message)).toEqual([]);
  });
});
