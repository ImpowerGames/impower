import { describe, expect, it } from "vitest";
import { createBesideImageDefinitions } from "../../src/attributes/besideSource";
import { rasterLayerOfPath } from "../../src/attributes/rasterSource";
import { createRasterImageDefinitions } from "../../src/attributes/rasterSource";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const workspace = Object.create(SparkdownWorkspace.prototype) as SparkdownWorkspace;
workspace.loadConfiguration({ imageFiles: "**/*.{png,webp,svg}" });

const encoded = (root: string) => (path: string) => root + path.split("/").map(encodeURIComponent).join("/");

const HOSTS: [string, (path: string) => string][] = [
  ["the web editor's plain URI", (path) => `file://local/${path}`],
  ["VS Code's encoded URI", encoded("file:///c%3A/proj/")],
  ["VS Code's encoded URI on a network share", encoded("file://server/share/")],
];

const fileOf = (uri: string) =>
  ({
    uri,
    type: workspace.getFileType(uri),
    name: workspace.getFileName(uri),
    ext: workspace.getFileExtension(uri),
    src: uri,
    version: 1,
  }) as File;

const NAMES = [
  "face.happy",
  "face.happy#2",
  "face.happy?2",
  "face.happy%41",
  "face.happy%",
  "face.happy%20x",
  "face.happy%2523",
];

describe.each(HOSTS)("a layer file read from %s (#2708)", (_, uriOf) => {
  it.each(NAMES)("is the layer %s of its portrait folder", (name) => {
    const files = [fileOf(uriOf("assets/ava/10 base.png")), fileOf(uriOf(`assets/ava/20 ${name}.png`))];
    const { layeredImages, diagnostics } = createRasterImageDefinitions(files);
    expect(Object.keys(layeredImages)).toEqual(["ava"]);
    expect(layeredImages["ava"].attribute_vocabulary.layers.map((layer: { name: string }) => layer.name)).toEqual([
      name,
      "base",
    ]);
    expect(diagnostics).toEqual([]);
  });

  it.each(NAMES)("is the layer %s inside a numbered folder of that name", (name) => {
    const files = [
      fileOf(uriOf("assets/ava/10 base.png")),
      fileOf(uriOf(`assets/ava/20 ${name}/10 brows.png`)),
    ];
    const { layeredImages } = createRasterImageDefinitions(files);
    expect(Object.keys(layeredImages)).toEqual(["ava"]);
    expect(
      layeredImages["ava"].attribute_vocabulary.layers.map((layer: { name: string }) => layer.name).sort(),
    ).toEqual(["base", "brows", name].sort());
  });

  it.each(NAMES)("is the layer %s of the picture it sits beside", (name) => {
    const files = [fileOf(uriOf("assets/ava.png")), fileOf(uriOf(`assets/ava 20 ${name}.png`))];
    const { layeredImages } = createBesideImageDefinitions(files, () => false);
    expect(Object.keys(layeredImages)).toEqual(["ava"]);
    expect(Object.keys(layeredImages["ava"].assets)).toEqual(["ava.png", `ava 20 ${name}.png`]);
    expect(layeredImages["ava"].attribute_vocabulary.layers.map((layer: { name: string }) => layer.name)).toContain(
      name,
    );
  });

  it("is named by its whole file name in an explicit layeredimage", () => {
    const main = uriOf("main.sd");
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        {
          uri: main,
          type: "script",
          name: "main",
          ext: "sd",
          text: "define ava as layeredimage with\n  assets = {}\nend\n",
          version: 1,
          languageId: "sparkdown",
        },
        ...NAMES.map((name) => fileOf(uriOf(`assets/ava/20 ${name}.png`))),
      ] as never,
    });
    const { program } = compiler.compile({ textDocument: { uri: main } });
    expect(Object.keys(program.context?.["image"] ?? {})).toEqual(
      expect.arrayContaining(NAMES.map((name) => `20 ${name}`)),
    );
  });
});

it("reads a literal %20 in a plain path as part of the name (#2708)", () => {
  expect(rasterLayerOfPath("assets/ava/20 a%20b.png")?.name).toBe("a%20b");
  expect(rasterLayerOfPath("assets/ava/20%20face.happy.png")?.name).toBe("face.happy");
});
