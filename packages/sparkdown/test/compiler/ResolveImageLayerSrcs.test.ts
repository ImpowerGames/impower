import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import { resolveImageLayers } from "../../src/compiler/syntax/imageResolution";

const MAIN_URI = "file://proj/main.sd";

const assetFile = (uri: string, text?: string): File => {
  const base = uri.split("/").slice(-1)[0]!;
  const dot = base.lastIndexOf(".");
  return {
    uri,
    type: "image",
    name: dot >= 0 ? base.slice(0, dot) : base,
    ext: dot >= 0 ? base.slice(dot + 1) : "",
    src: `/file:/local/assets/${base}?v=1`,
    text,
  };
};

const compile = (text: string, assets: File[]) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
      ...assets,
    ],
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
};

const layersOf = (program: any, type: string, name: string) =>
  resolveImageLayers(program.context, program.context?.[type]?.[name]).map((l) => l.src);

describe("resolveImageLayerSrcs", () => {
  it("returns layers bottom-first, matching the order the game paints", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    image.bg__base,
    image.bg__prop,
    image.bg__light,
  }
}
`,
      [
        assetFile("file://proj/a/bg__base.png"),
        assetFile("file://proj/a/bg__prop.png"),
        assetFile("file://proj/a/bg__light.png"),
      ],
    );
    expect(layersOf(program, "layeredimage", "bg")).toEqual([
      "/file:/local/assets/bg__base.png?v=1",
      "/file:/local/assets/bg__prop.png?v=1",
      "/file:/local/assets/bg__light.png?v=1",
    ]);
  });

  it("flattens a keyed assets table in declaration order", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    base = image.bg__base,
    prop = image.bg__prop,
  }
}
`,
      [
        assetFile("file://proj/a/bg__base.png"),
        assetFile("file://proj/a/bg__prop.png"),
      ],
    );
    expect(layersOf(program, "layeredimage", "bg")).toEqual([
      "/file:/local/assets/bg__base.png?v=1",
      "/file:/local/assets/bg__prop.png?v=1",
    ]);
  });

  it("returns a single entry for a plain image (nothing to composite)", () => {
    const program = compile("", [assetFile("file://proj/a/photo.png")]);
    expect(layersOf(program, "image", "photo")).toEqual([
      "/file:/local/assets/photo.png?v=1",
    ]);
  });

  it("treats a filtered svg as one already-flattened source", () => {
    const program = compile("", [
      assetFile(
        "file://proj/a/portrait.svg",
        `<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>`,
      ),
    ]);
    const layers = layersOf(program, "filteredimage", "portrait");
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatch(/^data:image\/svg\+xml,/);
  });

  it("descends through a filteredimage onto its layered root", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    image.bg__base,
    image.bg__prop,
  }
}

define filteredimage.bg_dim {
  image = layeredimage.bg
}
`,
      [
        assetFile("file://proj/a/bg__base.png"),
        assetFile("file://proj/a/bg__prop.png"),
      ],
    );
    expect(layersOf(program, "filteredimage", "bg_dim")).toEqual([
      "/file:/local/assets/bg__base.png?v=1",
      "/file:/local/assets/bg__prop.png?v=1",
    ]);
  });

  it("keeps a layer that reuses an asset an earlier layer already used", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    image.bg__base,
    image.bg__prop,
    image.bg__base,
  }
}
`,
      [
        assetFile("file://proj/a/bg__base.png"),
        assetFile("file://proj/a/bg__prop.png"),
      ],
    );
    expect(layersOf(program, "layeredimage", "bg")).toHaveLength(3);
  });

  it("skips layers that do not resolve", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    image.bg__missing,
    image.bg__real,
  }
}
`,
      [assetFile("file://proj/a/bg__real.png")],
    );
    expect(layersOf(program, "layeredimage", "bg")).toEqual([
      "/file:/local/assets/bg__real.png?v=1",
    ]);
  });

  it("terminates on a circular chain", () => {
    const program = compile(
      `define filteredimage.loop_a {
  image = filteredimage.loop_b
}

define filteredimage.loop_b {
  image = filteredimage.loop_a
}
`,
      [],
    );
    expect(layersOf(program, "filteredimage", "loop_a")).toEqual([]);
  });
});
