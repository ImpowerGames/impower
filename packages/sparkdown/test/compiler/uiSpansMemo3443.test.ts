import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";

const URI = "file://proj/main.sd";

const SOURCE = [
  "override style.card {",
  "  background_color = \"black\"",
  "}",
  "replace layout main {",
  "  box",
  "}",
  "scene start",
  "  Hello.",
  "end",
  "",
].join("\n");

const script = (text: string): File => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const configured = () => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [script(SOURCE)] });
  return compiler;
};

describe("the UI span memo", () => {
  it("keeps no spans for a tree whose scan failed partway", () => {
    const expected = configured().uiSpansOf(URI);
    expect(expected.length).toBeGreaterThan(0);
    const compiler = configured();
    const doc = compiler.documents.get(URI)!;
    const lineAt = doc.lineAt;
    doc.lineAt = () => {
      throw new Error("scan failed");
    };
    expect(() => compiler.uiSpansOf(URI)).toThrow("scan failed");
    doc.lineAt = lineAt;
    expect(compiler.uiSpansOf(URI)).toEqual(expected);
  });
});
