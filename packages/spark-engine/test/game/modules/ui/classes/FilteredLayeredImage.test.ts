import { describe, expect, it } from "vitest";
import { UIModule } from "../../../../../src/game/modules/ui/classes/UIModule";

class ProbeUIModule extends UIModule {
  constructor(context: any) {
    super({} as any);
    (this as any)._context = context;
    Object.defineProperty(this, "context", {
      get: () => context,
      configurable: true,
    });
  }
}

const image = (name: string) => ({
  $type: "image",
  $name: name,
  src: `/file:/local/assets/${name}.png?v=1`,
});

const ref = (name: string, type = "image") => ({ $type: type, $name: name });

const context = {
  image: {
    portrait__hat: image("portrait__hat"),
    portrait__body: image("portrait__body"),
  },
  layeredimage: {
    portrait: {
      $type: "layeredimage",
      $name: "portrait",
      assets: {
        "hat.on": ref("portrait__hat"),
        "body": ref("portrait__body"),
      },
    },
  },
  filteredimage: {
    p: {
      $type: "filteredimage",
      $name: "p",
      image: ref("portrait", "layeredimage"),
      attributes: [] as string[],
    },
  },
};

describe("filtered image over a layered root", () => {
  it("refreshes the layer set after an attribute changes", () => {
    const ctx = structuredClone(context);
    const ui = new ProbeUIModule(ctx);
    expect(ui.getImageSrcsByName("p")).toHaveLength(1);
    ctx.filteredimage.p.attributes = ["hat"];
    expect(ui.getImageSrcsByName("p")).toHaveLength(2);
    ctx.filteredimage.p.attributes = ["hat", "hat.off"];
    expect(ui.getImageSrcsByName("p")).toHaveLength(1);
  });

  it("does not preload the unfiltered root as well as its selected variant", () => {
    const ctx = structuredClone(context) as any;
    ctx.filteredimage.portrait = { $type: "filteredimage", $name: "portrait", image: { $type: "layeredimage", $name: "portrait" }, attributes: [] };
    expect(new ProbeUIModule(ctx).pictures.getImageAssets("", "portrait").map(a => a.src)).toEqual([
      "/file:/local/assets/portrait__body.png?v=1",
    ]);
  });
  it("resolves to the surviving layers instead of nothing", () => {
    const ui = new ProbeUIModule(structuredClone(context));
    expect(ui.getImageSrcsByName("p")).toEqual([
      "/file:/local/assets/portrait__body.png?v=1",
    ]);
  });

  it("applies defaults to a plain layered image", () => {
    const ui = new ProbeUIModule(structuredClone(context));
    expect(ui.getImageSrcsByName("portrait")).toEqual([
      "/file:/local/assets/portrait__body.png?v=1",
    ]);
  });

  it("terminates when a layer points back at the filtered image", () => {
    const cyclic = structuredClone(context) as any;
    cyclic.layeredimage.portrait.assets = { 0: ref("p", "filteredimage") };
    const ui = new ProbeUIModule(cyclic);
    expect(() => ui.getImageSrcsByName("p")).not.toThrow();
  });

  it("keeps a surviving layer that is itself a group", () => {
    const nested = structuredClone(context) as any;
    nested.image.eyes__open = image("eyes__open");
    nested.image.eyes__brow = image("eyes__brow");
    nested.layeredimage.eyes = {
      $type: "layeredimage",
      $name: "eyes",
      assets: { 0: ref("eyes__open"), 1: ref("eyes__brow") },
    };
    nested.layeredimage.portrait.assets["eyes"] = ref("eyes", "layeredimage");

    expect(nested.filteredimage.p).toBeDefined();
    expect(new ProbeUIModule(nested).getImageSrcsByName("p")).toEqual([
      "/file:/local/assets/portrait__body.png?v=1",
      "/file:/local/assets/eyes__open.png?v=1",
      "/file:/local/assets/eyes__brow.png?v=1",
    ]);
  });
});
