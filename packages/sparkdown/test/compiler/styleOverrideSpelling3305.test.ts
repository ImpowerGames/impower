import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

function styles(text: string): Record<string, any> {
  const uri = "file://proj/main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\nend\n`, version: 1, languageId: "sparkdown" }],
  } as any);
  return (compiler.compile({ textDocument: { uri } } as any).program as any).context.style;
}

describe("a restyled builtin takes the author's property whichever way it is spelled", () => {
  test("a hyphenated key replaces the builtin's underscored key", { timeout: 60_000 }, () => {
    const paper = styles("style paper {\n  background-color = slate_10\n}\n").paper;
    expect(paper["background-color"]).toBe("slate_10");
    expect(paper).not.toHaveProperty("background_color");
  });

  test("a hyphenated key in a nested rule replaces the builtin's underscored key there", { timeout: 60_000 }, () => {
    const ink = styles("style ink {\n  text-color = red_50\n  @theme(dark) {\n    text-color = red_90\n  }\n}\n").ink;
    expect(ink["text-color"]).toBe("red_50");
    expect(ink).not.toHaveProperty("text_color");
    expect(ink["@theme(dark)"]).toEqual({ "text-color": "red_90" });
  });

  test("the later of two spellings in one author's style is the one kept", { timeout: 60_000 }, () => {
    const paper = styles('style paper {\n  background-color = slate_10\n}\ndefine style.paper {\n  background_color = "white"\n}\n').paper;
    expect(paper.background_color).toBe("white");
    expect(paper).not.toHaveProperty("background-color");
  });
});
