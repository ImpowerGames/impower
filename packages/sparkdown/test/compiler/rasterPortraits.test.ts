import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { resolveImageLayers } from "../../src/compiler/syntax/imageResolution";
import { SparkdownWorkspace } from "../../src/workspace/classes/SparkdownWorkspace";

const uri = "file://proj/main.sd";
const asset = (path: string): File => ({
  uri: `file://proj/assets/${path}`,
  type: "image",
  name: path.split("/").at(-1)!.split(".")[0]!,
  ext: SparkdownWorkspace.prototype.getFileExtension(`file://proj/assets/${path}`),
  src: `/file:/local/assets/${path}?v=1`,
});
const compile = (text = "") => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [
    { uri, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 },
    asset("background.png"),
    asset("mia/90 body.png"),
    asset("mia/30 face.neutral default.png"),
    asset("mia/30 face.happy.png"),
    asset("mia/10 hat.on.png"),
    asset("office/20 door.closed default.png"),
    asset("office/20 door.open.png"),
    asset("office/90 room.png"),
  ] });
  return compiler.compile({ textDocument: { uri } }).program!;
};

describe("raster portraits from numbered image folders", () => {
  it("keeps ordinary image assets working", () => {
    expect(compile().context?.["image"]?.["background"]?.src).toContain("background.png");
  });

  it("creates independent folder images and applies defaults with lowest number on top", () => {
    const context = compile().context!;
    expect(context["layeredimage"]?.["mia"]).toBeDefined();
    expect(resolveImageLayers(context, context["layeredimage"]?.["mia"]).map(l => l.src)).toEqual([
      "/file:/local/assets/mia/90 body.png?v=1",
      "/file:/local/assets/mia/30 face.neutral default.png?v=1",
    ]);
    expect(resolveImageLayers(context, context["layeredimage"]?.["office"]).map(l => l.src)).toEqual([
      "/file:/local/assets/office/90 room.png?v=1",
      "/file:/local/assets/office/20 door.closed default.png?v=1",
    ]);
  });

  it("selects multiple attributes without retaining inactive alternatives", () => {
    const context = compile().context!;
    const look = { $type: "filteredimage", $name: "party", image: { $type: "layeredimage", $name: "mia" }, attributes: ["happy", "hat"] };
    context["filteredimage"] ??= {};
    context["filteredimage"]["party"] = look;
    expect(resolveImageLayers(context, look).map(l => l.src)).toEqual([
      "/file:/local/assets/mia/90 body.png?v=1",
      "/file:/local/assets/mia/30 face.happy.png?v=1",
      "/file:/local/assets/mia/10 hat.on.png?v=1",
    ]);
  });

  it("lets an explicit layeredimage override its folder", () => {
    const context = compile("define layeredimage.mia {\n  assets = { image.background }\n}\n").context!;
    expect(resolveImageLayers(context, context["layeredimage"]?.["mia"]).map(l => l.src)).toEqual([
      "/file:/local/assets/background.png?v=1",
    ]);
  });
});
