import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const SOURCE = `scene main
  Hello.
end

component frame {
  box { slot }
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}

layout radio {
  content #kind=dialogue #variant=receive {
    text
  }
}
`;

const file = (text: string, version: number) => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version,
  languageId: "sparkdown",
});

function marked(compiler: SparkdownCompiler, text: string): string[] {
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return ((program.diagnostics as any)?.[URI] ?? [])
    .filter((d: any) => d.code === "variant-layouts")
    .map((d: any) => {
      const { start, end } = d.range;
      return `${start.line}:${lines[start.line]!.slice(start.character, end.character)}`;
    });
}

function cold(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [file(text, 1)] } as any);
  return marked(compiler, text);
}

describe("the variant warning after an edit above the layouts (I-2744)", () => {
  it("marks the written props where a fresh compile marks them", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [file(SOURCE, 1)] } as any);
    expect(marked(compiler, SOURCE)).toEqual(["10:#variant=receive", "15:#variant=receive"]);

    const inserted = "  Hello again.\n  And again.\n";
    const edited = SOURCE.replace("  Hello.\n", `  Hello.\n${inserted}`);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } }, text: inserted }],
    });
    expect(marked(compiler, edited)).toEqual(cold(edited));
    expect(marked(compiler, edited)).toEqual(["12:#variant=receive", "17:#variant=receive"]);
  });
});
