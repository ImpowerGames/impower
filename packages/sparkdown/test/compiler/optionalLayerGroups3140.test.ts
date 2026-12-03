import { describe, expect, it } from "vitest";
import { buildAttributeVocabulary, evaluateAttributeVisibility } from "../../src/attributes";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { filterImage } from "../../src/compiler/utils/filterImage";
import { resolveImageLayers } from "../../src/compiler/utils/resolveImageLayers";
import { resolveImageReference } from "../../src/compiler/utils/resolveImageReference";
import { sortFilteredName } from "../../src/compiler/utils/sortFilteredName";

const MAIN = "file:///proj/main.sd";
const RAFFLES = "file:///proj/assets/raffles.svg";
const PORTRAITS = "file:///proj/assets/Images/Portraits";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g id="pose"><g id="body"><path d="M0 0"/></g><g id="phone" data-name="arms.phone"><path d="M1 1"/></g><g id="arm-left"><path d="M2 2"/></g></g></svg>`;

const compile = (text: string, files: object[]): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...files] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const messages = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
    .filter((message) => !message.startsWith("Unused"));

const drawnSvg = (program: SparkProgram, reference: string) => {
  const image = resolveImageReference(program.context, { $name: sortFilteredName(reference) });
  const { src } = filterImage(program.context!, image as never);
  return decodeURIComponent(src ?? "");
};

const leaf = (src: string) => src.slice(src.lastIndexOf("/") + 1);

describe("a group with no default is an optional layer", () => {
  it("hides the group's layers without a diagnostic", () => {
    const vocabulary = buildAttributeVocabulary([
      { key: "shown", name: "details" },
      { key: "a", parent: "shown", name: "face.happy" },
    ]);
    const result = evaluateAttributeVisibility(vocabulary, {});
    expect(result.visible["a"]).toBe(false);
    expect(result.diagnostics).toEqual([]);
  });

  it("draws an SVG picture without its optional arms.phone group until the script chooses it, with no diagnostic", () => {
    const svg = { uri: RAFFLES, type: "image", name: "raffles", ext: "svg", text: SVG, src: "/raffles.svg" };
    const program = compile("scene start\n  [[raffles]]\n  [[raffles:arms.phone]]\nend\n", [svg]);
    expect(messages(program)).toEqual([]);
    const rest = drawnSvg(program, "raffles");
    expect(rest).toContain("id='body'");
    expect(rest).toContain("id='arm-left'");
    expect(rest).not.toContain("id='phone'");
    expect(drawnSvg(program, "raffles:arms.phone")).toContain("id='phone'");
  });

  it("draws only the body of a portrait folder with no face default, with no warning", () => {
    const raster = (name: string) => ({
      uri: `${PORTRAITS}/mia/${name}`,
      type: "image",
      name: name.slice(0, -4),
      ext: "png",
      src: `${PORTRAITS}/mia/${name}`,
    });
    const program = compile("scene start\n  [[mia]]\nend\n", [raster("90 body.png"), raster("30 face.happy.png"), raster("30 face.sad.png")]);
    const reference = resolveImageReference(program.context, { $name: "mia" });
    expect(resolveImageLayers(program.context, reference).map((layer) => leaf(layer.src))).toEqual(["90 body.png"]);
    expect(messages(program)).toEqual([]);
  });
});
