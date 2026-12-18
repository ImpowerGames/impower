import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, it } from "vitest";
import { getFileReferences } from "../../src/utils/providers/getFileReferences";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

describe("lowercase builtin asset define kinds in language server (#3593)", () => {
  const SCRIPT = [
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
    "",
    "scene start",
    "  ((play music theme))",
    "  [[kit]]",
    "  [[mia@party]]",
    "end",
  ].join("\n");

  const baseProgram = compileProject(SCRIPT, [
    { name: "bg", ext: "png", type: "image" as const },
    { name: "mia", ext: "svg", type: "image" as const },
    { name: "piano", ext: "mp3", type: "audio" as const },
  ]);

  it("offers layeredimage, filteredimage, and layeredaudio after define and omits underscored spellings", () => {
    const oldLayeredImage = ["layered", "image"].join("_");
    const oldFilteredImage = ["filtered", "image"].join("_");
    const oldLayeredAudio = ["layered", "audio"].join("_");

    const layLabels = complete("define lay@1", { program: baseProgram }).items.map((item) => item.label);
    expect(layLabels).toContain("layeredimage");
    expect(layLabels).toContain("layeredaudio");
    expect(layLabels).not.toContain(oldLayeredImage);
    expect(layLabels).not.toContain(oldLayeredAudio);

    const filLabels = complete("define fil@1", { program: baseProgram }).items.map((item) => item.label);
    expect(filLabels).toContain("filteredimage");
    expect(filLabels).not.toContain(oldFilteredImage);
  });

  it("offers layeredaudio definitions in audio directive completions and maps layeredaudio file references", () => {
    const audioLabels = complete("scene start\n  ((play music th@1))\nend\n", { program: baseProgram }).items.map(
      (item) => item.label,
    );
    expect(audioLabels).toContain("theme");

    const imageLabels = complete("scene start\n  [[ki@1]]\nend\n", { program: baseProgram }).items.map(
      (item) => item.label,
    );
    expect(imageLabels).toContain("kit");

    const mainUri = "file:///proj/main.sd";
    const pianoUri = "file:///proj/assets/piano.mp3";
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    documents.set({ textDocument: { uri: mainUri, text: SCRIPT, version: 1, languageId: "sparkdown" } });
    const workspace = {
      annotations: (uri: string) => documents.annotations(uri),
      document: (uri: string) => documents.get(uri),
      tree: (uri: string) => documents.tree(uri),
      uris: () => [...documents.keys()],
      fileUris: () => [mainUri, pianoUri],
      getFileName: (uri: string) => (uri === pianoUri ? "piano" : "main"),
      getFileType: (uri: string) => (uri === pianoUri ? "audio" : "script"),
      file: (uri: string) =>
        uri === pianoUri
          ? { uri: pianoUri, name: "piano", type: "audio", ext: "mp3", src: "/file:/local/assets/piano.mp3" }
          : undefined,
      getMainScriptUri: () => mainUri,
      compilerConfig: undefined,
      findFiles: () => [],
    } as any;

    const refs = getFileReferences(workspace, baseProgram, pianoUri);
    expect(refs?.references.length).toBeGreaterThan(0);
  });

  it("provides hovers on layeredimage and filteredimage directive references", async () => {
    const mainUri = "file:///proj/main.sd";
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    documents.set({ textDocument: { uri: mainUri, text: SCRIPT, version: 1, languageId: "sparkdown" } });
    const document = documents.get(mainUri)!;
    const tree = documents.tree(mainUri);
    const annotations = documents.annotations(mainUri);
    const atNeedle = (needle: string, offset: number) => {
      const idx = SCRIPT.indexOf(needle) + offset;
      const before = SCRIPT.slice(0, idx);
      return { line: before.split("\n").length - 1, character: idx - (before.lastIndexOf("\n") + 1) };
    };

    const kitHover = await getHover(document, tree, annotations, baseProgram, undefined, atNeedle("[[kit]]", 3));
    expect(kitHover).toBeTruthy();

    const partyHover = await getHover(
      document,
      tree,
      annotations,
      baseProgram,
      undefined,
      atNeedle("[[mia@party]]", 4),
    );
    expect(partyHover).toBeTruthy();
  });
});
