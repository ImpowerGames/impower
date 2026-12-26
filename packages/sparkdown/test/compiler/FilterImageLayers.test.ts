import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import { filterImage } from "../../src/compiler/syntax/imageResolution";
import { getImagePreviewSrc } from "../../src/compiler/syntax/imagePreview";
import { resolveImageLayers } from "../../src/compiler/syntax/imageResolution";

const MAIN_URI = "file://proj/main.sd";

const assetFile = (name: string): File => ({
  uri: `file://proj/assets/${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `/file:/local/assets/${name}.png?v=1`,
});

const compile = (text: string, assets: string[]) => {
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
      ...assets.map(assetFile),
    ],
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
};

const source = (
  layers: Record<string, string>,
  excludes: string[],
) => `define layeredimage.portrait {
  assets = {
${Object.entries(layers)
  .map(([key, asset]) => `    ["${key}"] = image.${asset},`)
  .join("\n")}
  }
}

define filteredimage.p {
  image = layeredimage.portrait,
  attributes = { ${excludes.map((e) => `"${e}.off"`).join(", ")} }
}
`;

const drawnLayers = (program: any) => {
  const filteredImage = program.context?.filteredimage?.p;
  return (filterImage(program.context!, filteredImage).layers ?? []).map(
    (l: { $name: string }) => l.$name,
  );
};

describe("filterImage over a layeredimage root", () => {
  it("keeps every layer the filter does not remove, not just one", () => {
    const program = compile(
      source(
        {
          "hat.on": "portrait__hat",
          "body": "portrait__body",
          "scarf.on": "portrait__scarf",
          "shoes": "portrait__shoes",
        },
        ["hat", "scarf"],
      ),
      [
        "portrait__hat",
        "portrait__body",
        "portrait__scarf",
        "portrait__shoes",
      ],
    );
    expect(drawnLayers(program)).toEqual([
      "portrait__body",
      "portrait__shoes",
    ]);
  });

  it("removes only what the filter names", () => {
    const program = compile(
      source(
        {
          "hat.on": "portrait__hat",
          "body": "portrait__body",
        },
        ["hat"],
      ),
      ["portrait__hat", "portrait__body"],
    );
    expect(drawnLayers(program)).toEqual(["portrait__body"]);
  });

  it("draws every default layer when the filter removes nothing", () => {
    const program = compile(
      `define layeredimage.portrait {
  assets = {
    ["hat.on"] = image.portrait__hat,
    ["body"] = image.portrait__body,
  }
}

define filteredimage.p {
  image = layeredimage.portrait
}
`,
      ["portrait__hat", "portrait__body"],
    );
    expect(drawnLayers(program)).toEqual(["portrait__body"]);
  });

  it("previews the same layers the game draws", () => {
    const program = compile(
      source(
        {
          "hat.on": "portrait__hat",
          "body": "portrait__body",
        },
        ["hat"],
      ),
      ["portrait__hat", "portrait__body"],
    );
    expect(
      resolveImageLayers(
        program.context,
        program.context?.["filteredimage"]?.["p"],
      ).map((l) => l.src),
    ).toEqual(["/file:/local/assets/portrait__body.png?v=1"]);
  });

  it("hovers the surviving layer, not the one the filter removed", () => {
    const program = compile(
      source(
        {
          "hat.on": "portrait__hat",
          "body": "portrait__body",
        },
        ["hat"],
      ),
      ["portrait__hat", "portrait__body"],
    );
    const filteredImage = program.context?.["filteredimage"]?.["p"];
    filterImage(program.context!, filteredImage);
    expect(getImagePreviewSrc(program.context, filteredImage)).toBe(
      "/file:/local/assets/portrait__body.png?v=1",
    );
  });

  it("previews default attributes when passed a layered image directly", () => {
    const program = compile(source({ "hat.on": "portrait__hat", body: "portrait__body" }, []), ["portrait__hat", "portrait__body"]);
    expect(getImagePreviewSrc(program.context, program.context?.["layeredimage"]?.["portrait"])).toBe("/file:/local/assets/portrait__body.png?v=1");
  });

  it("survives a layeredimage that has no assets yet", () => {
    const program = compile(
      `define layeredimage.portrait {
  scale = 1
}

define filteredimage.p {
  image = layeredimage.portrait
}
`,
      [],
    );
    expect(() => drawnLayers(program)).not.toThrow();
    expect(drawnLayers(program)).toEqual(["none"]);
  });

  it("survives a HAND-BUILT layeredimage with no assets at all", () => {
    const context: any = {
      layeredimage: {
        portrait: { $type: "layeredimage", $name: "portrait" },
      },
      filteredimage: {
        p: {
          $type: "filteredimage",
          $name: "p",
          image: { $type: "layeredimage", $name: "portrait" },
          attributes: [],
        },
      },
    };
    expect(filterImage(context, context.filteredimage.p).layers ?? []).toEqual([]);
  });

  it("re-derives the same set when called again on the same struct", () => {
    const program = compile(
      source(
        {
          "hat.on": "portrait__hat",
          "body": "portrait__body",
        },
        ["hat"],
      ),
      ["portrait__hat", "portrait__body"],
    );
    expect(drawnLayers(program)).toEqual(["portrait__body"]);
    expect(drawnLayers(program)).toEqual(["portrait__body"]);
  });
});
