import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const builtins = {
  morph: { grand: { $type: "morph", $name: "grand" } },
  grand: { base: { $type: "grand", $name: "base" } },
};

const errorsOf = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    definitions: { builtins },
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}scene start\n  Hi.\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === 1)
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
};

describe("a define's as parent declared under a subtype of its kind", () => {
  test("resolves the parent the builtins declare under a subtype of the kind", () => {
    const errors = errorsOf("define morph.child as base {\n  blend = cut\n}\n");
    expect(errors.filter((m) => m.includes("`base`"))).toEqual([]);
  });

  test("still reports a parent no table of the kind or its subtypes holds", () => {
    const errors = errorsOf("define morph.child as missing {\n  blend = cut\n}\n");
    expect(errors.filter((m) => m.startsWith("No morph is named `missing`."))).toHaveLength(1);
  });
});
