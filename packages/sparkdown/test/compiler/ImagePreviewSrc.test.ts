import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import {
  IMAGE_PREVIEW_HEIGHT,
  getImagePreviewMarkup,
  getImagePreviewSrc,
} from "../../src/compiler/syntax/imagePreview";
import { filterImage } from "../../src/compiler/syntax/imageResolution";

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

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><circle cx="1" cy="1" r="1"/></svg>`;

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

const previewOf = (program: any, type: string, name: string) =>
  getImagePreviewSrc(program.context, program.context?.[type]?.[name]);

describe("image preview src resolution", () => {
  it("resolves a plain image to its workspace src", () => {
    const program = compile("", [assetFile("file://proj/a/photo.jpg")]);
    expect(previewOf(program, "image", "photo")).toBe(
      "/file:/local/assets/photo.jpg?v=1",
    );
  });

  it("resolves a layeredimage through its first layer reference", () => {
    const program = compile(
      `define layeredimage.bg_danbys {
  assets = {
    image.bg_danbys__base,
    image.bg_danbys__prop,
  }
}
`,
      [
        assetFile("file://proj/a/bg_danbys__base.png"),
        assetFile("file://proj/a/bg_danbys__prop.png"),
      ],
    );
    expect(
      program.context?.["layeredimage"]?.["bg_danbys"]?.["assets"]?.[0]?.[
        "src"
      ],
    ).toBeUndefined();
    expect(previewOf(program, "layeredimage", "bg_danbys")).toBe(
      "/file:/local/assets/bg_danbys__base.png?v=1",
    );
  });

  it("resolves a layeredimage whose assets are a keyed table, not an array", () => {
    const program = compile(
      `define layeredimage.bg_shop {
  assets = {
    base = image.bg_shop__base,
    prop = image.bg_shop__prop,
  }
}
`,
      [
        assetFile("file://proj/a/bg_shop__base.png"),
        assetFile("file://proj/a/bg_shop__prop.png"),
      ],
    );
    expect(previewOf(program, "layeredimage", "bg_shop")).toBe(
      "/file:/local/assets/bg_shop__base.png?v=1",
    );
  });

  it("resolves an svg's implicit filteredimage to its filtered source", () => {
    const program = compile("", [
      assetFile("file://proj/a/portrait.svg", SVG),
    ]);
    const src = previewOf(program, "filteredimage", "portrait");
    expect(src).toMatch(/^data:image\/svg\+xml,/);
  });

  it("falls back to the root image when a filteredimage filters to no source", () => {
    const program = compile(
      `define layeredimage.bg_town {
  assets = {
    image.bg_town__base,
  }
}

define filteredimage.bg_town_dim {
  image = layeredimage.bg_town
}
`,
      [assetFile("file://proj/a/bg_town__base.png")],
    );
    expect(
      filterImage(program.context!, program.context?.["filteredimage"]?.["bg_town_dim"]).src,
    ).toBeUndefined();
    expect(previewOf(program, "filteredimage", "bg_town_dim")).toBe(
      "/file:/local/assets/bg_town__base.png?v=1",
    );
  });

  it("skips missing layers instead of giving up on the whole image", () => {
    const program = compile(
      `define layeredimage.bg_partial {
  assets = {
    image.bg_missing_layer,
    image.bg_partial__real,
  }
}
`,
      [assetFile("file://proj/a/bg_partial__real.png")],
    );
    expect(previewOf(program, "layeredimage", "bg_partial")).toBe(
      "/file:/local/assets/bg_partial__real.png?v=1",
    );
  });

  it("terminates on a circular reference chain", () => {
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
    expect(previewOf(program, "filteredimage", "loop_a")).toBeUndefined();
  });

  it("does not chase a non-image struct that shares an image's name", () => {
    const program = compile(
      `define character.hero {
  name = "HERO"
}
`,
      [assetFile("file://proj/a/hero.png")],
    );
    expect(previewOf(program, "character", "hero")).toBeUndefined();
  });

  it("escapes the markup it builds", () => {
    const program = compile("", [assetFile('file://proj/a/we"ird.png')]);
    const markup = getImagePreviewMarkup(
      program.context,
      program.context?.["image"]?.['we"ird'],
    );
    expect(markup).toBe(
      `<img src="/file:/local/assets/we&quot;ird.png?v=1" alt="we&quot;ird" height="180" style="height:180px" />`,
    );
  });
});

describe("image preview markup height", () => {
  const VIEWBOX_ONLY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5760 3240"><circle cx="1" cy="1" r="1"/></svg>`;

  const markupFor = (program: any, type: string, name: string) =>
    getImagePreviewMarkup(program.context, program.context?.[type]?.[name]);

  it("states the height inline for a filtered image over a viewBox-only svg", () => {
    const program = compile(
      `define filteredimage.portrait_angry {
  image = image.portrait
}
`,
      [assetFile("file://proj/a/portrait.svg", VIEWBOX_ONLY_SVG)],
    );
    const markup = markupFor(program, "filteredimage", "portrait_angry");
    expect(markup).toBeDefined();
    expect(markup).toContain(`style="height:${IMAGE_PREVIEW_HEIGHT}px"`);
    expect(markup).toContain(`height="${IMAGE_PREVIEW_HEIGHT}"`);
  });

  it("states the height inline for a raster image too", () => {
    const program = compile("", [assetFile("file://proj/a/backdrop.png")]);
    const markup = markupFor(program, "image", "backdrop");
    expect(markup).toContain(`style="height:${IMAGE_PREVIEW_HEIGHT}px"`);
  });

  it("states the height inline for a layered image", () => {
    const program = compile(
      `define layeredimage.bg {
  assets = {
    image.bg__base,
    image.bg__prop,
  }
}
`,
      [
        assetFile("file://proj/a/bg__base.png"),
        assetFile("file://proj/a/bg__prop.png"),
      ],
    );
    const markup = markupFor(program, "layeredimage", "bg");
    expect(markup).toContain(`style="height:${IMAGE_PREVIEW_HEIGHT}px"`);
  });

  it("asks for the same number in the attribute and the inline style", () => {
    const program = compile("", [assetFile("file://proj/a/backdrop.png")]);
    const markup = markupFor(program, "image", "backdrop")!;
    const attribute = /height="(\d+)"/.exec(markup)?.[1];
    const inline = /style="height:(\d+)px"/.exec(markup)?.[1];
    expect(attribute).toBe(String(IMAGE_PREVIEW_HEIGHT));
    expect(inline).toBe(attribute);
  });

  it("asks for a height that draws something", () => {
    expect(IMAGE_PREVIEW_HEIGHT).toBe(180);
    const program = compile("", [assetFile("file://proj/a/backdrop.png")]);
    expect(markupFor(program, "image", "backdrop")).toContain(
      `height="180" style="height:180px"`,
    );
  });
});
