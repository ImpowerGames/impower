import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { File } from "../../src/compiler/types/File";

const uri = "file:///project/main.sd";

const asset = (path: string, type: "image" | "audio" = "image"): File => ({
  uri: `file:///project/assets/${path}`,
  type,
  name: path.split("/").at(-1)!.replace(/\.[^.]+$/, ""),
  ext: path.split(".").at(-1)!,
  src: `/file:/local/assets/${path}`,
});

const compile = (lines: string[], files: File[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, name: "main", type: "script", ext: "sd", text: lines.join("\n"), version: 1, languageId: "sparkdown" },
      ...files,
    ],
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

describe("lowercase builtin asset define kinds (#3593)", () => {
  it("compiles layeredimage, filteredimage and layeredaudio into program.context", () => {
    const program = compile(
      [
        "scene start",
        "  First beat.",
        "end",
        "",
        "define layeredimage.kit {",
        "  assets = { image.bg }",
        "}",
        "",
        "define filteredimage.mia@party {",
        "  image = image.mia",
        '  attributes = { "happy" }',
        "}",
        "",
        "define layeredaudio.theme {",
        "  assets = { audio.piano }",
        "}",
      ],
      [asset("bg.png", "image"), asset("mia.png", "image"), asset("piano.mp3", "audio")],
    );

    const diagnostics = program.diagnostics?.[uri] ?? [];
    expect(diagnostics).toEqual([]);
    const context = program.context as Record<string, Record<string, Record<string, unknown>> | undefined> | undefined;
    expect(context?.["layeredimage"]?.["kit"]).toBeDefined();
    expect(context?.["layeredimage"]?.["kit"]?.["$type"]).toBe("layeredimage");
    expect(context?.["filteredimage"]?.["mia@party"]).toBeDefined();
    expect(context?.["filteredimage"]?.["mia@party"]?.["$type"]).toBe("filteredimage");
    expect(context?.["layeredaudio"]?.["theme"]).toBeDefined();
    expect(context?.["layeredaudio"]?.["theme"]?.["$type"]).toBe("layeredaudio");
    expect(context?.[["layered", "image"].join("_")]).toBeUndefined();
    expect(context?.[["filtered", "image"].join("_")]).toBeUndefined();
    expect(context?.[["layered", "audio"].join("_")]).toBeUndefined();
  });

  it("rejects the removed underscored asset define kinds with define-kind errors", () => {
    const oldLayeredImage = ["layered", "image"].join("_");
    const oldFilteredImage = ["filtered", "image"].join("_");
    const oldLayeredAudio = ["layered", "audio"].join("_");
    const program = compile(
      [
        "scene start",
        "  First beat.",
        "end",
        "",
        `define ${oldLayeredImage}.kit {`,
        "  assets = { image.bg }",
        "}",
        "",
        `define ${oldFilteredImage}.mia@party {`,
        "  image = image.mia",
        '  attributes = { "happy" }',
        "}",
        "",
        `define ${oldLayeredAudio}.theme {`,
        "  assets = { audio.piano }",
        "}",
      ],
      [asset("bg.png", "image"), asset("mia.png", "image"), asset("piano.mp3", "audio")],
    );

    const diagnostics = program.diagnostics?.[uri] ?? [];
    const defineKindErrors = diagnostics.filter((d) => d.code === "define-kind");
    expect(defineKindErrors).toHaveLength(3);
    const messages = defineKindErrors.map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.some((m) => m.includes(oldLayeredImage))).toBe(true);
    expect(messages.some((m) => m.includes(oldFilteredImage))).toBe(true);
    expect(messages.some((m) => m.includes(oldLayeredAudio))).toBe(true);
    const unresolved = diagnostics.filter((d) => d.code === "unresolved-name");
    expect(unresolved).toHaveLength(3);
    const context = program.context as Record<string, Record<string, unknown> | undefined> | undefined;
    expect(context?.["layeredimage"]?.["kit"]).toBeUndefined();
    expect(context?.["filteredimage"]?.["mia@party"]).toBeUndefined();
    expect(context?.["layeredaudio"]?.["theme"]).toBeUndefined();
  });
});
