import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { getDocumentColors } from "../../src/utils/providers/getDocumentColors";

vi.setConfig({ testTimeout: 60_000 });

const URI = "file:///proj/main.sd";

const swatchesOf = (value: string) => {
  const text = `scene start\nHi.\nend\n\ndefine brick as color with\n  value = "#aa3322"\nend\n\ndefine bob as character with\n  color = ${value}\nend\n\ndefine bad as color with\n  value = "notacolor"\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { schemas: { character: { $schema: { color: ["", { $type: "color" }] } } } },
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  const docs = new SparkdownDocumentRegistry(["colors"]);
  docs.set({ textDocument: { uri: URI, text, languageId: "sparkdown", version: 1 } });
  const doc = docs.get(URI)!;
  return getDocumentColors(doc, docs.annotations(URI), program)
    .filter((c) => c.range.start.line === 9)
    .map((c) => [doc.getText(c.range), c.color] as const);
};

describe("a define's colour property shows a swatch only for a colour", () => {
  test("a colour definition assigned to it shows that colour", () => {
    const swatches = swatchesOf("color.brick");
    expect(swatches.map(([text]) => text)).toEqual(["color.brick"]);
    expect(swatches[0]![1].red).toBeCloseTo(0xaa / 255);
    expect(swatches[0]![1].green).toBeCloseTo(0x33 / 255);
  });

  test("a name that is not a colour shows no swatch", () => {
    expect(swatchesOf("accent")).toEqual([]);
  });

  test("a colour definition whose value is not a colour shows no swatch", () => {
    expect(swatchesOf("color.bad")).toEqual([]);
  });
});
