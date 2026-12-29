import { describe, expect, it, vi } from "vitest";
import { buildAttributeVocabulary } from "../../src/attributes";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownFileRegistry } from "../../src/compiler/documents/SparkdownFileRegistry";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { filterImage, resolveImageLayers, resolveImageReference, sortFilteredName } from "../../src/compiler/syntax/imageResolution";
import {
  buildFilteredSrc,
  getOrCreateFilteredSvg,
  parseImageFilterParam,
  serializeImageFilterParam,
  type FilteredSvgCache,
  type FilteredSvgFile,
} from "../../src/filters/filteredSvg";
import { parseMorphAssetRequest, serveMorphAsset } from "../../src/morph/assetService";
import { serializeMorphRecipe } from "../../src/morph/recipe";
import { MorphBakeService } from "../../src/morph/service";
import { blink, portrait } from "../morph/fixtures";

const MAIN = "file:///proj/main.sd";
const ASSETS = "file:///proj/assets/Images/Portraits";
const SCRIPT = "scene start\n  [[mia]]\n  [[mia:arms.phone_left]]\nend\n";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g id="body"/><g id="down" data-name="hand_right arms.down default"/><g id="phone" data-name="hand_right arms.phone_left"/></svg>`;

const compile = (files: object[]): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: SCRIPT, version: 1, languageId: "sparkdown" }, ...files] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const messages = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));

const reference = (program: SparkProgram, name: string) =>
  resolveImageReference(program.context, { $name: sortFilteredName(name) });

const drawnFiles = (program: SparkProgram, name: string) =>
  resolveImageLayers(program.context, reference(program, name)).map((layer) => layer.src.slice(layer.src.lastIndexOf("/") + 1));

const raster = (path: string, name: string) => ({ uri: `${ASSETS}/${path}`, type: "image", name, ext: "png", src: `${ASSETS}/${path}` });

const memoryCache = () => {
  const store = new Map<string, string>();
  const cache: FilteredSvgCache & { store: Map<string, string> } = {
    store,
    match: async (key) => (store.has(key) ? new Response(store.get(key)!) : undefined),
    put: async (key, response) => {
      store.set(key, await response.text());
    },
    delete: async (key) => store.delete(key),
    keys: async () => [...store.keys()].map((url) => ({ url })),
  };
  return cache;
};

const file = (svg: string): FilteredSvgFile => new File([svg], "art.svg", { type: "image/svg+xml", lastModified: 1 }) as FilteredSvgFile;

const cachedByEarlierRelease = async (cache: ReturnType<typeof memoryCache>, version: RegExp, earlier: string, body: string) => {
  await vi.waitFor(() => expect(cache.store.size).toBe(1));
  const [key] = [...cache.store.keys()];
  expect(key).toMatch(version);
  const seeded = memoryCache();
  seeded.store.set(key!.replace(version, earlier), body);
  return seeded;
};

describe("a script line chooses a layer by an underscored word", () => {
  it("draws the layer of an SVG, with no diagnostic", () => {
    const program = compile([{ uri: `${ASSETS}/mia.svg`, type: "image", name: "mia", ext: "svg", text: SVG, src: "/mia.svg" }]);
    const drawn = (name: string) => decodeURIComponent(filterImage(program.context!, reference(program, name) as never).src ?? "");
    expect(messages(program)).toEqual([]);
    expect(drawn("mia")).toContain("id='down'");
    expect(drawn("mia")).not.toContain("id='phone'");
    expect(drawn("mia:arms.phone_left")).toContain("id='phone'");
    expect(drawn("mia:arms.phone_left")).not.toContain("id='down'");
  });

  it("draws the layer file beside a picture, with no diagnostic", () => {
    const program = compile([
      raster("mia.png", "mia"),
      raster("mia 20 arms.down default.png", "mia"),
      raster("mia 20 arms.phone_left.png", "mia"),
    ]);
    expect(messages(program)).toEqual([]);
    expect(drawnFiles(program, "mia")).toEqual(["mia.png", "mia 20 arms.down default.png"]);
    expect(drawnFiles(program, "mia:arms.phone_left")).toEqual(["mia.png", "mia 20 arms.phone_left.png"]);
  });

  it("draws the layer file of a portrait folder, with no diagnostic", () => {
    const program = compile([
      raster("mia/90 body.png", "90 body"),
      raster("mia/20 hand_right arms.down default.png", "20 hand_right arms"),
      raster("mia/20 hand_right arms.phone_left.png", "20 hand_right arms"),
    ]);
    expect(messages(program)).toEqual([]);
    expect(drawnFiles(program, "mia:arms.phone_left")).toEqual(["90 body.png", "20 hand_right arms.phone_left.png"]);
  });
});

describe("an underscored option reaches the image service", () => {
  it("is written into the image's address and read back", () => {
    const src = buildFilteredSrc({ src: "/file:/local/mia.svg?v=1", ext: "svg" }, { arms: "phone_left" })!;
    const param = new URL(src, "http://localhost").searchParams.get("attributes")!;
    expect(parseImageFilterParam(param)).toEqual({ arms: "phone_left" });
  });
});

describe("what an earlier release cached is read again", () => {
  it("rebuilds a vocabulary recorded before underscores joined words", () => {
    const registry = new SparkdownFileRegistry();
    const uri = "file:///mia.svg";
    registry.add({ file: { uri, name: "mia", ext: "svg", type: "image", text: SVG, attribute_vocabulary: { ...buildAttributeVocabulary([]), version: 3 } } });
    expect(registry.get(uri)?.attribute_vocabulary?.groups["arms"]?.options).toEqual(["down", "phone_left"]);
  });

  it("does not serve a filtered image cached before underscores joined words", async () => {
    const serve = async (cache: FilteredSvgCache) =>
      (await getOrCreateFilteredSvg(cache, "local/mia.svg", file(SVG), serializeImageFilterParam({ arms: "down" })!))!.text();
    const current = memoryCache();
    await serve(current);
    const served = await serve(await cachedByEarlierRelease(current, /fv=\d+/, "fv=4", SVG));
    expect(served).toContain("id='down'");
    expect(served).not.toContain("id='phone'");
  });

  it("does not serve a morph artifact cached before underscores joined words", async () => {
    const request = parseMorphAssetRequest(new URLSearchParams({ attributes: "{}", morph: serializeMorphRecipe(blink()), key: "ref-key" }));
    if (!request || request === "invalid") throw new Error("unreadable request");
    const serve = async (cache: FilteredSvgCache) =>
      (await serveMorphAsset({ service: new MorphBakeService(), cache, path: "local/mia.svg", file: file(portrait({ dx: 0, dy: 0 })), request })).text();
    const current = memoryCache();
    const baked = await serve(current);
    const earlier = JSON.stringify({ ...JSON.parse(baked), rest: "<svg/>" });
    expect(await serve(await cachedByEarlierRelease(current, /bf=\d+/, "bf=30", earlier))).toBe(baked);
  });
});
