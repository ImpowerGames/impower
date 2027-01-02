import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const uri = "file:///project/main.sd";
const asset = (path: string, type = "image"): File => ({
  uri: `file:///project/assets/${path}`,
  type,
  name: path.split("/").at(-1)!.replace(/\.[^.]+$/, ""),
  ext: path.split(".").at(-1)!,
  src: `/file:/local/assets/${path}`,
});
const compilerFor = (text: string, files: File[] = [], useBuiltinsPrelude = true) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude,
    files: [
      { uri, name: "main", type: "script", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...files,
    ],
  });
  return compiler;
};
const compile = (lines: string[], files: File[] = [], useBuiltinsPrelude = true) =>
  compilerFor(lines.join("\n"), files, useBuiltinsPrelude).compile({ textDocument: { uri } }).program;
const warnings = (program: ReturnType<typeof compile>) =>
  (program.diagnostics?.[uri] ?? []).map((d) => ({
    message: reportText(d),
    line: d.range.start.line,
    from: d.range.start.character,
    to: d.range.end.character,
  }));
const missing = (program: ReturnType<typeof compile>) =>
  warnings(program).filter((w) => isUnresolved(w.message));

describe("asset references in define bodies", () => {
  it("reads a bare name of a declared image or filtered image as a variable (I-4074)", () => {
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
    expect(missing(program)).toEqual([
      { message: coded("unresolved-variable", { name: "source" }), line: 7, from: 10, to: 16 },
      { message: coded("unresolved-variable", { name: "warm" }), line: 11, from: 10, to: 14 },
    ]);
  });

  it("reads a bare name of an image file or a layered image as a variable (I-4074)", () => {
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
    expect(missing(program)).toEqual([
      { message: coded("unresolved-variable", { name: "backdrop" }), line: 3, from: 13, to: 21 },
      { message: coded("unresolved-variable", { name: "backdrop" }), line: 7, from: 10, to: 18 },
      { message: coded("unresolved-variable", { name: "stack" }), line: 11, from: 10, to: 15 },
    ]);
  });

  it("accepts the typed names of a circular pair, which the cycle check reports", () => {
    const program = compile([
      "First beat.",
      "",
      "define filteredimage.loop_a {",
      "  image = filteredimage.loop_b",
      "}",
      "",
      "define filteredimage.loop_b {",
      "  image = filteredimage.loop_a",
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
      { message: coded("unresolved-variable", { name: "does_not_exist_anywhere" }), line: 3, from: 10, to: 33 },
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
      { message: coded("unresolved-name", { type: "filteredimage", name: "missing" }), line: 3, from: 24, to: 31 },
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
      { message: coded("unresolved-name", { type: "image", name: "missing" }), line: 3, from: 16, to: 23 },
      { message: coded("unresolved-name", { type: "layeredimage", name: "missing" }), line: 7, from: 23, to: 30 },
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
      { message: coded("unresolved-name", { type: "filteredimage", name: "backdrop" }), line: 3, from: 24, to: 32 },
    ]);
  });

  it("accepts typed references to declared assets of each type", () => {
    const program = compile(
      [
        "First beat.",
        "",
        "define layeredimage.stack {",
        "  assets = { image.backdrop }",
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
      { message: coded("unresolved-variable", { name: "missing3" }), line: 2, from: 11, to: 19 },
      { message: coded("unresolved-variable", { name: "missing4" }), line: 5, from: 12, to: 20 },
    ]);
  });

  it("reads a parenthesized bare name of a declared asset as a variable (I-4074)", () => {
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
    expect(missing(program)).toEqual([
      { message: coded("unresolved-variable", { name: "backdrop" }), line: 2, from: 11, to: 19 },
      { message: coded("unresolved-variable", { name: "warm" }), line: 5, from: 12, to: 16 },
    ]);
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
      { message: coded("unresolved-name", { type: "filteredimage", name: "missing" }), line: 2, from: 25, to: 32 },
    ]);
  });

  it("checks a value whatever its key looks like", () => {
    const program = compile(
      [
        "First beat.",
        "override style.card {",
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
      [2, coded("unresolved-variable", { name: "backdrop" })],
      [3, coded("unresolved-name", { type: "image", name: "missing" })],
      [4, coded("unresolved-name", { type: "filteredimage", name: "missing" })],
      [6, coded("unresolved-name", { type: "image", name: "missing" })],
      [7, coded("unresolved-name", { type: "image", name: "missing" })],
    ]);
  });

  it("warns on a typed name nothing supplies in a list, a table and a nested block (#3905)", () => {
    const program = compile([
      "override style.card {",
      "  pictures = { image.missing }",
      "  table = { mask = filteredimage.missing }",
      "  layers { layeredimage.missing }",
      "  direct = image.missing2",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: coded("unresolved-name", { type: "image", name: "missing" }), line: 1, from: 21, to: 28 },
      { message: coded("unresolved-name", { type: "filteredimage", name: "missing" }), line: 2, from: 33, to: 40 },
      { message: coded("unresolved-name", { type: "layeredimage", name: "missing" }), line: 3, from: 24, to: 31 },
      { message: coded("unresolved-name", { type: "image", name: "missing2" }), line: 4, from: 17, to: 25 },
    ]);
  });

  it("warns on a bare name declared nowhere in a list, a table and a nested block (#3908)", () => {
    const program = compile([
      "define helper {",
      "  list = { missing1 }",
      '  table = { a = missing2, ["b"] = (missing3) }',
      "  deep = { { missing4 }, a = { b = missing5 } }",
      "  layers {",
      "    missing6",
      "    { missing7 }",
      "    c = missing8",
      "  }",
      "}",
      "define layeredimage.stack {",
      "  assets = { missing9 }",
      "}",
    ]);
    const at = [
      [1, 11],
      [2, 16],
      [2, 35],
      [3, 13],
      [3, 35],
      [5, 4],
      [6, 6],
      [7, 8],
      [11, 13],
    ] as const;
    expect(missing(program)).toEqual(
      at.map(([line, from], index) => ({
        message: coded("unresolved-variable", { name: `missing${index + 1}` }),
        line,
        from,
        to: from + 8,
      })),
    );
  });

  it("accepts a nested bare name of a variable and a type, and a typed asset of every kind", () => {
    const program = compile(
      [
        "store hp = 1",
        "define helper {",
        "}",
        "define layeredimage.stack {",
        "  assets = { image.backdrop }",
        "}",
        "define filteredimage.warm {",
        "  image = image.backdrop",
        "}",
        "define layeredaudio.mix {",
        "  assets = { audio.song, synth.beep }",
        "}",
        "define synth.beep {",
        "  volume = 1",
        "}",
        "define other {",
        "  list = { hp, helper, image.backdrop, layeredimage.stack, filteredimage.warm, audio.song }",
        "  rest = { layeredaudio.mix, synth.beep, video.clip, font.face }",
        "  table = { a = audio.song, b = { c = image.backdrop } }",
        "  layers {",
        "    image.backdrop",
        "    { d = layeredaudio.mix }",
        "  }",
        "  sound = audio.song",
        "}",
        "override style.card {",
        "  pictures = { image.backdrop, audio.song }",
        "}",
      ],
      [
        asset("backdrop.png"),
        asset("song.mp3", "audio"),
        asset("clip.mp4", "video"),
        asset("face.ttf", "font"),
      ],
    );
    expect(missing(program)).toEqual([]);
  });

  it("checks every entry however deep it sits", () => {
    const program = compile(
      [
        "define layeredimage.stack {",
        "  assets = { image.backdrop, image.gone1; (image.gone2) }",
        "}",
        "override style.card {",
        "  hover {",
        "    mask = image.gone3",
        "    layeredimage.stack",
        "    image.gone4",
        "    { cover = filteredimage.gone5 }",
        "  }",
        "  table = {",
        "    { image.gone6 },",
        '    ["key"] = layeredimage.gone7,',
        "    next =",
        "      image.gone8,",
        "  }",
        "}",
      ],
      [asset("backdrop.png")],
    );
    expect(missing(program).map((w) => [w.line, w.message])).toEqual([
      [1, coded("unresolved-name", { type: "image", name: "gone1" })],
      [1, coded("unresolved-name", { type: "image", name: "gone2" })],
      [5, coded("unresolved-name", { type: "image", name: "gone3" })],
      [7, coded("unresolved-name", { type: "image", name: "gone4" })],
      [8, coded("unresolved-name", { type: "filteredimage", name: "gone5" })],
      [11, coded("unresolved-name", { type: "image", name: "gone6" })],
      [12, coded("unresolved-name", { type: "layeredimage", name: "gone7" })],
      [14, coded("unresolved-name", { type: "image", name: "gone8" })],
    ]);
  });

  it("leaves a nested name that is not a whole value, or belongs to a local, alone", () => {
    const program = compile([
      "define helper {",
      "  table = { x = image.gone or 1, 1 or image.gone }",
      "  function pick()",
      "    local image = { shade = 1 }",
      "    local copy = { image.shade }",
      "    return copy",
      "  end",
      "}",
    ]);
    expect(missing(program)).toEqual([]);
  });

  it("warns once on a name declared nowhere beside a local's read (#1437)", () => {
    const program = compile([
      "function outer(v)",
      "  define thing {",
      "    n = { a = v, b = nowhere, c = { d = v + 1, e = absent } }",
      "  }",
      "  return thing.n",
      "end",
    ]);
    expect(missing(program)).toEqual([
      { message: coded("unresolved-variable", { name: "nowhere" }), line: 2, from: 21, to: 28 },
      { message: coded("unresolved-variable", { name: "absent" }), line: 2, from: 51, to: 57 },
    ]);
    const constant = compile([
      "function outer(v)",
      "  define thing {",
      "    n = { a = v, b = nowhere }",
      "  }",
      "  return thing.n",
      "end",
    ]);
    expect(missing(constant)).toEqual([
      { message: coded("unresolved-variable", { name: "nowhere" }), line: 2, from: 21, to: 28 },
    ]);
  });

  it("accepts `image.none` as no picture, and only for that kind", () => {
    const program = compile([
      "define layeredimage.empty {",
      "  assets = { image.none }",
      "}",
      "define filteredimage.plain {",
      "  image = image.none",
      "}",
      "override style.card {",
      "  pictures = { filteredimage.none }",
      "}",
    ]);
    expect(missing(program)).toEqual([
      { message: coded("unresolved-name", { type: "filteredimage", name: "none" }), line: 7, from: 29, to: 33 },
    ]);
  });

  it("finds no missing picture in the builtins", () => {
    const text = readFileSync(resolve(__dirname, "../../src/compiler/builtins/builtins.sd"), "utf8");
    expect(
      missing(compile([text], [], false)).filter((w) => /^unresolved-name .*"type":"(?:layered|filtered)?image"/.test(w.message)),
    ).toEqual([]);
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
      "override style.card {",
      "  pictures = { filteredimage.warm }",
      "}",
      "",
      "define layeredimage.stack {",
      "  assets = { filteredimage.warm }",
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

    const bare = { message: coded("unresolved-variable", { name: "warm" }), line: 7, from: 10, to: 14 };
    expect(missing(compiler.compile({ textDocument: { uri } }).program)).toEqual([bare]);
    expect(edit("Last beat.", "Last beat, edited.")).toEqual([bare]);
    expect(edit("define filteredimage.warm {", "define filteredimage.warmer {")).toEqual([
      bare,
      { message: coded("unresolved-name", { type: "filteredimage", name: "warm" }), line: 11, from: 24, to: 28 },
      { message: coded("unresolved-name", { type: "filteredimage", name: "warm" }), line: 15, from: 29, to: 33 },
      { message: coded("unresolved-name", { type: "filteredimage", name: "warm" }), line: 19, from: 27, to: 31 },
    ]);
    expect(edit("First beat.", "\nFirst beat again.")).toContainEqual({
      message: coded("unresolved-name", { type: "filteredimage", name: "warm" }),
      line: 20,
      from: 27,
      to: 31,
    });
    expect(edit("\nFirst beat again.", "store warm = 1")).toHaveLength(3);
    expect(edit("store warm = 1", "First beat again.")).toHaveLength(4);
    expect(edit("define filteredimage.warmer {", "define filteredimage.warm {")).toEqual([bare]);
    expect(edit("  image = warm\n", "  image = warm2\n")).toEqual([
      { message: coded("unresolved-variable", { name: "warm2" }), line: 7, from: 10, to: 15 },
    ]);
    expect(edit("  image = warm2\n", "  image = warm\n")).toEqual([bare]);
    expect(edit("{ filteredimage.warm }", "{ filteredimage.cold }")).toEqual([
      bare,
      { message: coded("unresolved-name", { type: "filteredimage", name: "cold" }), line: 15, from: 29, to: 33 },
    ]);
    expect(edit("{ filteredimage.cold }", "{ filteredimage.cold or 1 }")).toEqual([bare]);
    expect(edit(" or 1", "")).toHaveLength(2);
  });
});
