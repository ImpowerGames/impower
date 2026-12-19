import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///main.sd";

const errorsOf = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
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

const KINDS = ["style", "animation", "theme", "framing", "stream", "texteffect"];

describe("a config define's `as` parent declared under a type of its kind", () => {
  test.each(KINDS)("a %s accepts a parent declared under a builtin kind that is one of its defines", (kind) => {
    expect(errorsOf(`define ${kind}.character { }\n\ndefine character.hero { }\n\ndefine ${kind}.card as hero { }\n`)).toEqual([]);
  });

  test.each(KINDS)("a %s accepts a parent declared under a declared type that is one of its defines", (kind) => {
    expect(
      errorsOf(`define family { }\n\ndefine ${kind}.family { }\n\ndefine family.base { }\n\ndefine ${kind}.child as base { }\n`),
    ).toEqual([]);
  });

  test.each(KINDS.filter((kind) => kind !== "style"))(
    "a %s refuses a parent reached only through style, whose literal defines have no run-time table",
    (kind) => {
      const refusal = `No ${kind} is named \`hero\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`;
      expect(errorsOf(`define ${kind}.style { }\n\ndefine style.hero { }\n\ndefine ${kind}.card as hero { }\n`)).toEqual([refusal]);
      expect(
        errorsOf(`define ${kind}.style { }\n\ndefine style.character { }\n\ndefine character.hero { }\n\ndefine ${kind}.card as hero { }\n`),
      ).toEqual([refusal]);
    },
  );

  test.each(KINDS)("a %s refuses a parent declared under a type that is not one of its defines", (kind) => {
    expect(errorsOf(`define family { }\n\ndefine family.base { }\n\ndefine ${kind}.child as base { }\n`)).toEqual([
      `No ${kind} is named \`base\`. The \`as\` parent of \`define ${kind}.NAME as PARENT { … }\` is declared as \`define ${kind}.PARENT { … }\`.`,
    ]);
  });
});
