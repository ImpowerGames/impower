import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { File } from "../../src/compiler/types/File";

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
      "define filtered_image.warm {",
      "  image = source",
      "}",
      "",
      "define filtered_image.portrait {",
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
        "define layered_image.stack {",
        "  assets = { backdrop }",
        "}",
        "",
        "define filtered_image.warm {",
        "  image = backdrop",
        "}",
        "",
        "define filtered_image.stacked {",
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
      "define filtered_image.loop_a {",
      "  image = loop_b",
      "}",
      "",
      "define filtered_image.loop_b {",
      "  image = loop_a",
      "}",
    ]);
    expect(missing(program)).toEqual([]);
  });

  it("keeps the warning on a bare name declared nowhere", () => {
    const program = compile([
      "First beat.",
      "",
      "define filtered_image.warm {",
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
      "define filtered_image.warm {",
      "  image = filtered_image.missing",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find filtered_image named `missing`", line: 3, from: 25, to: 32 },
    ]);
  });

  it("warns on a typed reference to an undeclared image or layered image", () => {
    const program = compile([
      "First beat.",
      "",
      "define filtered_image.warm {",
      "  image = image.missing",
      "}",
      "",
      "define filtered_image.cool {",
      "  image = layered_image.missing",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: "Cannot find image named `missing`", line: 3, from: 16, to: 23 },
      { message: "Cannot find layered_image named `missing`", line: 7, from: 24, to: 31 },
    ]);
  });

  it("warns on a typed reference whose name is declared only as another type", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define filtered_image.warm {",
        "  image = filtered_image.backdrop",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([
      { message: "Cannot find filtered_image named `backdrop`", line: 3, from: 25, to: 33 },
    ]);
  });

  it("accepts typed references to declared assets of each type", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define layered_image.stack {",
        "  assets = { backdrop }",
        "}",
        "",
        "define filtered_image.warm {",
        "  image = image.backdrop",
        "}",
        "",
        "define filtered_image.cool {",
        "  image = filtered_image.warm",
        "}",
        "",
        "define filtered_image.stacked {",
        "  image = layered_image.stack",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([]);
  });

  it("warns on a parenthesized bare name declared nowhere (#1612)", () => {
    const program = compile([
      "First beat.",
      "define filtered_image.a6 {",
      "  image = (missing3)",
      "}",
      "define filtered_image.a7 {",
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
        "define filtered_image.warm {",
        "  image = (backdrop)",
        "}",
        "define filtered_image.cool {",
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
        "define filtered_image.warm {",
        "  image = (filtered_image.missing)",
        "}",
        "define filtered_image.cool {",
        "  image = (image.backdrop)",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program)).toEqual([
      { message: "Cannot find filtered_image named `missing`", line: 2, from: 26, to: 33 },
    ]);
  });

  it("follows edits to the asset and to the reference across compiles", () => {
    let text = [
      "First beat.",
      "",
      "define filtered_image.warm {",
      '  src = "https://example.com/a.svg"',
      "}",
      "",
      "define filtered_image.portrait {",
      "  image = warm",
      "}",
      "",
      "define filtered_image.typed {",
      "  image = filtered_image.warm",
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
    expect(edit("define filtered_image.warm {", "define filtered_image.warmer {")).toEqual([
      { message: "Cannot find variable named `warm`", line: 7, from: 10, to: 14 },
      { message: "Cannot find filtered_image named `warm`", line: 11, from: 25, to: 29 },
    ]);
    expect(edit("First beat.", "First beat again.")).toHaveLength(2);
    expect(edit("define filtered_image.warmer {", "define filtered_image.warm {")).toEqual([]);
    expect(edit("  image = warm\n", "  image = warm2\n")).toEqual([
      { message: "Cannot find variable named `warm2`", line: 7, from: 10, to: 15 },
    ]);
    expect(edit("  image = warm2\n", "  image = warm\n")).toEqual([]);
  });
});
