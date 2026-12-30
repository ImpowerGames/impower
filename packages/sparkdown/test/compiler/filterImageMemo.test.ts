import { describe, expect, it, vi } from "vitest";


const counters = vi.hoisted(() => ({ visibility: 0 }));

vi.mock("../../src/attributes", async () => {
  const actual =
    await vi.importActual<typeof import("../../src/attributes")>("../../src/attributes");
  return {
    ...actual,
    evaluateAttributeVisibility: (
      ...args: Parameters<typeof actual.evaluateAttributeVisibility>
    ) => {
      counters.visibility += 1;
      return actual.evaluateAttributeVisibility(...args);
    },
  };
});

vi.resetModules();

const { buildSVGAttributeVocabulary } = await import("../../src/attributes");
const { filterImage, resolveImageAttributes } = await import(
  "../../src/compiler/syntax/imageResolution"
);

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g id='hat' data-name='hat.on'><path/></g><g id='body'><path/></g></svg>`;

const imageRootContext = (overrides: Record<string, unknown> = {}) => ({
  image: {
    portrait: {
      $type: "image",
      $name: "portrait",
      ext: "svg",
      src: "/file:/local/assets/portrait.svg?v=1",
      attribute_vocabulary: buildSVGAttributeVocabulary(SVG),
      ...overrides,
    } as any,
  },
  filteredimage: {
    p: {
      $type: "filteredimage",
      $name: "p",
      image: { $type: "image", $name: "portrait" },
      attributes: ["hat.off"],
    } as any,
  },
});

const layeredRootContext = () => ({
  image: {
    portrait__hat: {
      $type: "image",
      $name: "portrait__hat",
      src: "/file:/local/assets/portrait__hat.png?v=1",
    } as any,
    portrait__body: {
      $type: "image",
      $name: "portrait__body",
      src: "/file:/local/assets/portrait__body.png?v=1",
    } as any,
  },
  layeredimage: {
    portrait: {
      $type: "layeredimage",
      $name: "portrait",
      assets: {
        "hat.on": { $type: "image", $name: "portrait__hat" },
        body: { $type: "image", $name: "portrait__body" },
      },
    } as any,
  },
  filteredimage: {
    p: {
      $type: "filteredimage",
      $name: "p",
      image: { $type: "layeredimage", $name: "portrait" },
      attributes: ["hat.off"],
    } as any,
  },
});

const drawnLayers = (context: any): string[] =>
  (filterImage(context, context.filteredimage.p).layers ?? []).map(
    (l: { $name: string }) => l.$name,
  );

const filteredSrc = (context: any) =>
  filterImage(context, context.filteredimage.p).src;

describe("resolving the same filtered image twice", () => {
  it("evaluates layer visibility once", () => {
    const context = layeredRootContext();
    counters.visibility = 0;
    filterImage(context, context.filteredimage.p);
    filterImage(context, context.filteredimage.p);
    expect(drawnLayers(context)).toEqual(["portrait__body"]);
    expect(counters.visibility).toBe(1);
  });

  it("does not walk layer visibility at all for a plain image root", () => {
    const context = imageRootContext();
    counters.visibility = 0;
    expect(filteredSrc(context)).toMatch(/&attributes=/);
    expect(counters.visibility).toBe(0);
  });
});

describe("re-deriving when an input changes", () => {
  it("re-derives when the root file's signature changes", () => {
    const context = imageRootContext();
    expect(filteredSrc(context)).toContain("?v=1");
    context.image.portrait.src = "/file:/local/assets/portrait.svg?v=2";
    expect(filteredSrc(context)).toContain("?v=2");
  });

  it("re-derives when the root's type changes (#340)", () => {
    const context: any = imageRootContext();
    expect(typeof filteredSrc(context)).toBe("string");

    const root = context.image.portrait;
    const wasVocabulary = root.attribute_vocabulary;
    const layered = layeredRootContext();
    root.$type = "layeredimage";
    root.attribute_vocabulary = undefined;
    root.assets = layered.layeredimage.portrait.assets;
    context.image.portrait__hat = layered.image.portrait__hat;
    context.image.portrait__body = layered.image.portrait__body;
    context.filteredimage.p.image = { $type: "image", $name: "portrait" };
    expect(filteredSrc(context)).toBeUndefined();
    expect(drawnLayers(context)).toEqual(["portrait__body"]);

    root.$type = "image";
    root.attribute_vocabulary = wasVocabulary;
    delete root.assets;
    const result = filterImage(context, context.filteredimage.p);
    expect(result.layers).toBeUndefined();
    expect(typeof result.src).toBe("string");
  });

  it("tells no attributes apart from one empty attribute", () => {
    const context = imageRootContext();
    const look = context.filteredimage.p;
    look.attributes = [];
    expect(resolveImageAttributes(context, look).diagnostics).toEqual([]);
    look.attributes = [""];
    expect(resolveImageAttributes(context, look).diagnostics).toEqual([
      expect.objectContaining({ report: expect.objectContaining({ code: "unknown-attribute" }), attribute: "" }),
    ]);
    look.attributes = [];
    expect(resolveImageAttributes(context, look).diagnostics).toEqual([]);
  });

  it("re-derives when the root's file extension changes", () => {
    const context = imageRootContext({
      data: undefined,
      src: "/file:/local/assets/portrait?v=1",
    });
    expect(filteredSrc(context)).toMatch(/&attributes=/);
    context.image.portrait.ext = "png";
    expect(filteredSrc(context)).toBe("/file:/local/assets/portrait?v=1");
  });

  it("re-derives when a named look's attributes change", () => {
    const context = layeredRootContext();
    counters.visibility = 0;
    expect(drawnLayers(context)).toEqual(["portrait__body"]);
    context.filteredimage.p.attributes = ["hat.on"];
    expect(drawnLayers(context)).toEqual([
      "portrait__hat",
      "portrait__body",
    ]);
    expect(counters.visibility).toBe(2);
  });
});
