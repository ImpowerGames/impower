import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";

const uri = "file:///project/main.sd";
const asset = (path: string): File => ({
  uri: `file:///project/assets/${path}`,
  type: "image",
  name: path.split("/").at(-1)!.replace(/\.[^.]+$/, ""),
  ext: path.split(".").at(-1)!,
  src: `/file:/local/assets/${path}`,
});
const compilerFor = (text: string, files: File[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, name: "main", type: "script", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...files,
    ],
  });
  return compiler;
};
const compile = (lines: string[], files: File[] = []) =>
  compilerFor(lines.join("\n"), files).compile({ textDocument: { uri } }).program;
const warnings = (program: ReturnType<typeof compile>) =>
  (program.diagnostics?.[uri] ?? []).map((d) => ({
    message: typeof d.message === "string" ? d.message : d.message.value,
    line: d.range.start.line,
    from: d.range.start.character,
    to: d.range.end.character,
  }));
const missing = (program: ReturnType<typeof compile>) =>
  warnings(program).filter((w) => w.message.startsWith("Cannot find"));

describe("asset references in define bodies", () => {
  it("accepts a bare name of a declared image and filtered image (#1594)", () => {
    const program = compile([
      "First beat.",
      "",
      "define image.source {",
      '  src = "https://example.com/a.svg"',
      "}",
      "",
      "define filteredimage.warm {",
      "  image = source",
      "}",
      "",
      "define filteredimage.portrait {",
      "  image = warm",
      "}",
    ]);
    expect(missing(program)).toEqual([]);
  });

  it("accepts a bare name of an image file and of a layered image", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define layeredimage.stack {",
        "  assets = { backdrop }",
        "}",
        "",
        "define filteredimage.warm {",
        "  image = backdrop",
        "}",
        "",
        "define filteredimage.stacked {",
        "  image = stack",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([]);
  });

  it("accepts the bare names of a circular pair, which the cycle check reports", () => {
    const program = compile([
      "First beat.",
      "",
      "define filteredimage.loop_a {",
      "  image = loop_b",
      "}",
      "",
      "define filteredimage.loop_b {",
      "  image = loop_a",
      "}",
    ]);
    expect(missing(program)).toEqual([]);
  });

  it("keeps the warning on a bare name declared nowhere", () => {
    const program = compile([
      "First beat.",
      "",
      "define filteredimage.warm {",
      "  image = does_not_exist_anywhere",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find variable named `does_not_exist_anywhere`", line: 3, from: 10, to: 33 },
    ]);
  });

  it("warns on a typed reference to an undeclared look (#1593)", () => {
    const program = compile([
      "First beat.",
      "",
      "define filteredimage.warm {",
      "  image = filteredimage.missing",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find filteredimage named `missing`", line: 3, from: 24, to: 31 },
    ]);
  });

  it("warns on a typed reference to an undeclared image or layered image", () => {
    const program = compile([
      "First beat.",
      "",
      "define filteredimage.warm {",
      "  image = image.missing",
      "}",
      "",
      "define filteredimage.cool {",
      "  image = layeredimage.missing",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find image named `missing`", line: 3, from: 16, to: 23 },
      { message: "Cannot find layeredimage named `missing`", line: 7, from: 23, to: 30 },
    ]);
  });

  it("warns on a typed reference whose name is declared only as another type", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define filteredimage.warm {",
        "  image = filteredimage.backdrop",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([
      { message: "Cannot find filteredimage named `backdrop`", line: 3, from: 24, to: 32 },
    ]);
  });

  it("accepts typed references to declared assets of each type", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define layeredimage.stack {",
        "  assets = { backdrop }",
        "}",
        "",
        "define filteredimage.warm {",
        "  image = image.backdrop",
        "}",
        "",
        "define filteredimage.cool {",
        "  image = filteredimage.warm",
        "}",
        "",
        "define filteredimage.stacked {",
        "  image = layeredimage.stack",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([]);
  });

  it("warns on a parenthesized bare name declared nowhere (#1612)", () => {
    const program = compile([
      "First beat.",
      "define filteredimage.a6 {",
      "  image = (missing3)",
      "}",
      "define filteredimage.a7 {",
      "  image = ((missing4))",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find variable named `missing3`", line: 2, from: 11, to: 19 },
      { message: "Cannot find variable named `missing4`", line: 5, from: 12, to: 20 },
    ]);
  });

  it("accepts a parenthesized bare name of a declared asset", () => {
    const program = compile(
      [
        "First beat.",
        "define filteredimage.warm {",
        "  image = (backdrop)",
        "}",
        "define filteredimage.cool {",
        "  image = ((warm))",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([]);
  });

  it("checks a parenthesized typed reference", () => {
    const program = compile(
      [
        "First beat.",
        "define filteredimage.warm {",
        "  image = (filteredimage.missing)",
        "}",
        "define filteredimage.cool {",
        "  image = (image.backdrop)",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([
      { message: "Cannot find filteredimage named `missing`", line: 2, from: 25, to: 32 },
    ]);
  });

  it("checks a value whatever its key looks like", () => {
    const program = compile(
      [
        "First beat.",
        "define style.card {",
        "  (image) = backdrop",
        "  in = image.missing",
        "  (mask) = filteredimage.missing",
        "  shade =",
        "    image.missing",
        '  ["cover"] = image.missing',
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program).map((w) => [w.line, w.message])).toEqual([
      [3, "Cannot find image named `missing`"],
      [4, "Cannot find filteredimage named `missing`"],
      [6, "Cannot find image named `missing`"],
      [7, "Cannot find image named `missing`"],
    ]);
  });

  it("follows edits to the asset and to the reference across compiles", () => {
    let text = [
      "First beat.",
      "",
      "define filteredimage.warm {",
      '  src = "https://example.com/a.svg"',
      "}",
      "",
      "define filteredimage.portrait {",
      "  image = warm",
      "}",
      "",
      "define filteredimage.typed {",
      "  image = filteredimage.warm",
      "}",
      "",
      "Last beat.",
    ].join("\n");
    const compiler = compilerFor(text);
    let version = 1;
    const edit = (find: string, replace: string) => {
      const offset = text.indexOf(find);
      expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
      const position = (at: number) => {
        const before = text.slice(0, at).split("\n");
        return { line: before.length - 1, character: before.at(-1)!.length };
      };
      version += 1;
      compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [
          { range: { start: position(offset), end: position(offset + find.length) }, text: replace },
        ],
      } as never);
      text = text.slice(0, offset) + replace + text.slice(offset + find.length);
      const incremental = missing(compiler.compile({ textDocument: { uri } }).program);
      expect(incremental).toEqual(missing(compilerFor(text).compile({ textDocument: { uri } }).program));
      return incremental;
    };

    expect(missing(compiler.compile({ textDocument: { uri } }).program)).toEqual([]);
    expect(edit("Last beat.", "Last beat, edited.")).toEqual([]);
    expect(edit("define filteredimage.warm {", "define filteredimage.warmer {")).toEqual([
      { message: "Cannot find variable named `warm`", line: 7, from: 10, to: 14 },
      { message: "Cannot find filteredimage named `warm`", line: 11, from: 24, to: 28 },
    ]);
    expect(edit("First beat.", "First beat again.")).toHaveLength(2);
    expect(edit("define filteredimage.warmer {", "define filteredimage.warm {")).toEqual([]);
    expect(edit("  image = warm\n", "  image = warm2\n")).toEqual([
      { message: "Cannot find variable named `warm2`", line: 7, from: 10, to: 15 },
    ]);
    expect(edit("  image = warm2\n", "  image = warm\n")).toEqual([]);
  });
});
