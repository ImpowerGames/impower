import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { describe, expect, it } from "vitest";

describe("typewriter word_pause compilation", () => {
  it("compiles define typewriter.title with word_pause and zero diagnostics", () => {
    const uri = "file://proj/main.sd";
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      files: [
        {
          uri,
          type: "script",
          name: "main",
          ext: "sd",
          text: [
            "define typewriter.title {",
            "  letter_pause = 0",
            "  word_pause = 0.26",
            "}",
            "",
            "scene start",
            "",
            "^: _ACT ONE_",
            "",
            "end",
            "",
          ].join("\n"),
          version: 1,
          languageId: "sparkdown",
        },
      ],
    } as any);
    const result = compiler.compile({ textDocument: { uri } } as any);
    const diagnostics = result.program.diagnostics?.[uri] ?? [];
    expect(diagnostics).toEqual([]);
    const typewriter = (result.program.context as Record<string, any>)?.["typewriter"];
    expect(typewriter?.["title"]?.["word_pause"]).toBe(0.26);
    expect(typewriter?.["dialogue"]?.["word_pause"]).toBe(0);
  });
});
