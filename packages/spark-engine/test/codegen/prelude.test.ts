import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "../../src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";

const BUILTINS_DIR = resolve(
  __dirname,
  "../../../sparkdown/src/compiler/builtins",
);
const SRC_SD = resolve(BUILTINS_DIR, "builtins.sd");

function diagnose(optionals?: typeof DEFAULT_OPTIONAL_DEFINITIONS): any[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    definitions: { builtins: {} as any, ...(optionals ? { optionals } : {}) },
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: `${readFileSync(SRC_SD, "utf8")}\nscene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  const { program } = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  return (program as any).diagnostics?.["inmemory:///main.sd"] ?? [];
}

describe("builtins prelude", () => {
  test("builtins.sd compiles with no errors", () => {
    const errors = diagnose().filter((d) => d?.severity === 1);
    if (errors.length) {
      console.log("ERRORS:", JSON.stringify(errors.slice(0, 8), null, 2));
    }
    expect(errors.length, "compile errors in builtins.sd").toBe(0);
  });

  test("every property builtins.sd sets is declared by its type or marked with `declare`", () => {
    const flagged = diagnose(DEFAULT_OPTIONAL_DEFINITIONS).filter(
      (d) => d?.code === "unknown-property" || d?.code === "redundant-declare",
    );
    expect(flagged.map((d) => d.message)).toEqual([]);
  });
});
