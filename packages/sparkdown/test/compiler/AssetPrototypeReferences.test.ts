import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { resolveImageLayers } from "../../src/compiler/syntax/imageResolution";
import { resolveImageReference } from "../../src/compiler/syntax/imageResolution";
import { ProgramTransportDecoder, ProgramTransportEncoder } from "../../src/workspace/utils/programTransport";
import {
  lookupAnyStdLib,
  lookupStateAwareStdLib,
} from "../../src/ts-vm/StdLib";
import { lookupStdLibConstant } from "../../src/program/stdlib/stdLibConstants";
import {
  isPureNumberStdLibOp,
  isStdLibFunctionName,
  lookupGlobalStdLibBuiltin,
  lookupStdLibBuiltin,
  lookupStdLibDeprecation,
} from "../../src/program/stdlib/StdLibSignatures";
import { coded, isCoded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const uri = "file:///project/main.sd";
const names = ["ordinary", "toString", "constructor", "hasOwnProperty", "__proto__"];
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default" id="happy"/><g data-name="face.sad" id="sad"/></svg>';
const asset = (path: string, data?: string): File => ({
  uri: `file:///project/assets/${path}`,
  type: "image",
  name: path.split("/").at(-1)!.replace(/\.[^.]+$/, ""),
  ext: path.split(".").at(-1)!,
  src: `/file:/local/assets/${path}`,
  ...(data ? { data } : {}),
});
const compile = (text: string, files: File[] = [], seedBuiltinsIntoStory = false) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ seedBuiltinsIntoStory, files: [
    { uri, name: "main", type: "script", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ...files,
  ] });
  return compiler.compile({ textDocument: { uri } }).program;
};
const messages = (program: ReturnType<typeof compile>, target = uri) =>
  (program.diagnostics?.[target] ?? []).map(d => reportText(d));
const playerAssets = (program: ReturnType<typeof compile>) =>
  new ProgramTransportDecoder().decode(
    structuredClone(new ProgramTransportEncoder().encode(program)),
  ).assets!;

describe("prototype asset names at author reference boundaries (#1762)", () => {
  it.each(names)("warns when the referenced image %s is missing", name => {
    const program = compile(`scene start\n  [[show backdrop ${name}]]\n  Missing image.\nend\n`);
    const diagnostic = program.diagnostics?.[uri]?.find(d =>
      (reportText(d)) === coded("unresolved-name", { type: "image", name }),
    );
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.range).toEqual({ start: { line: 1, character: 18 }, end: { line: 1, character: 18 + name.length } });
  });

  it.each(names)("finds the existing image %s without a missing-reference warning", name => {
    const program = compile(`scene start\n  [[show backdrop ${name}]]\nend`, [asset(`${name}.png`)]);
    expect(messages(program).filter(m => isUnresolved(m))).toEqual([]);
    const image = resolveImageReference(program.assets, { $name: name });
    expect(resolveImageLayers(program.assets, image).map(layer => layer.src)).toEqual([`/file:/local/assets/${name}.png`]);
  });

  it.each(names)("creates the default filtered SVG look for %s", name => {
    const program = compile(`scene start\n  [[${name}]]\nend`, [asset(`${name}.svg`, svg)]);
    expect(Object.hasOwn(program.context!["filteredimage"]!, name)).toBe(true);
    const image = resolveImageReference(program.assets, { $name: name });
    const source = decodeURIComponent(resolveImageLayers(program.assets, image)[0]?.src ?? "");
    expect(source).toMatch(/id=['"]happy['"]/);
    expect(source).not.toMatch(/id=['"]sad['"]/);
  });

  it.each(names)("warns about an unavailable attribute on %s", name => {
    const program = compile(`scene start\n  [[${name}:face.nowhere]]\nend`, [asset(`${name}.svg`, svg)]);
    expect(messages(program).some(m => m === coded("unknown-attribute", { attribute: "face.nowhere" }))).toBe(true);
  });

  it.each(names)("constructs the raster portrait folder %s", name => {
    const program = compile(`scene start\n  [[${name}]]\nend`, [asset(`${name}/90 body.png`), asset(`${name}/30 face.happy default.png`)]);
    expect(Object.hasOwn(program.context!["layeredimage"]!, name)).toBe(true);
    expect(Object.hasOwn(program.context!["filteredimage"]!, name)).toBe(true);
    const image = resolveImageReference(program.assets, { $name: name });
    expect(resolveImageLayers(program.assets, image).map(layer => layer.src)).toEqual([
      `/file:/local/assets/${name}/90 body.png`, `/file:/local/assets/${name}/30 face.happy default.png`,
    ]);
    expect(Object.values(program.diagnostics ?? {}).flat().map(d => String(reportText(d))).filter(m => isCoded(m, "asset-collision", "asset-collision-in-file"))).toEqual([]);
  });

  it.each(names)("reports an omitted raster layer in folder %s", name => {
    const omitted = asset(`${name}/extra.png`);
    const program = compile(`scene start\n  [[${name}]]\nend`, [asset(`${name}/90 body.png`), omitted]);
    expect(messages(program, omitted.uri).some(m => m.includes("has no stacking number"))).toBe(true);
  });

  it.each(names)("keeps an explicit layered-image override named %s", name => {
    const program = compile(`define layeredimage.${name} {\n  assets = { image.background }\n}\nscene start\n  [[${name}]]\nend`, [asset(`${name}/90 body.png`), asset("background.png")]);
    const image = resolveImageReference(program.assets, { $type: "layeredimage", $name: name });
    expect(resolveImageLayers(program.assets, image).map(layer => layer.src)).toEqual(["/file:/local/assets/background.png"]);
  });

  it.each(names)("accepts the authored image definition named %s", name => {
    const program = compile(`define image.${name} {\n  src = "override.png"\n}\nscene start\n  [[show backdrop ${name}]]\n  A beat.\nend`);
    expect(messages(program)).toEqual([]);
  });

  it("still rejects a root definition named after a registered builtin", () => {
    const program = compile('define next {\n  src = "override.png"\n}\nscene start\n  A beat.\nend');
    expect(messages(program)).toContain("`next` cannot be used for the name of a define because it's a built in function");
  });

  it.each(names)("does not resolve %s through inherited stdlib entries", name => {
    expect(lookupStateAwareStdLib(name)).toBeNull();
    expect(lookupAnyStdLib(name)).toBeNull();
    expect(lookupGlobalStdLibBuiltin(name)).toBeNull();
    expect(isStdLibFunctionName(name)).toBe(false);
    expect(isPureNumberStdLibOp(name)).toBe(false);
    expect(lookupStdLibDeprecation(name)).toBeNull();
    expect(lookupStdLibConstant(name)).toBeUndefined();
    expect(lookupStdLibBuiltin("count", name, 0)).toBeNull();
    expect(lookupStdLibBuiltin(name, "toString", 0)).toBeNull();
  });

  it("still resolves registered stdlib entries and aliases", () => {
    expect(lookupStateAwareStdLib("next")).not.toBeNull();
    expect(lookupAnyStdLib("math.abs")).not.toBeNull();
    expect(lookupGlobalStdLibBuiltin("assert")).toBe("assert");
    expect(isStdLibFunctionName("math.abs")).toBe(true);
    expect(isPureNumberStdLibOp("math.abs")).toBe(true);
    expect(lookupStdLibDeprecation("table.getn")).toContain("deprecated");
    expect(lookupStdLibConstant("math.pi")).toBe(Math.PI);
    expect(lookupStdLibBuiltin("count", "turns", 1)).toBe("TURNS_SINCE");
    expect(lookupStdLibBuiltin("count", "turns", 0)).toBe("count.turns");
  });

  it.each(names.flatMap(name => [false, true].map(seed => ({ name, seed }))))(
    "keeps the authored source for $name when builtins are seeded: $seed",
    ({ name, seed }) => {
      const program = compile(`define image.${name} {\n  src = "override.png"\n}\nscene start\n  [[show backdrop ${name}]]\n  A beat.\nend`, [asset(`${name}.png`)], seed);
      const assets = playerAssets(program);
      const image = resolveImageReference(assets, { $name: name });
      expect(resolveImageLayers(assets, image).map(layer => layer.src)).toEqual(["override.png"]);
    },
  );

  it.each((["audio", "font", "video"] as const).flatMap(type => names.map(name => ({ type, name }))))(
    "keeps the authored source for the transported $type/$name asset",
    ({ type, name }) => {
      const ext = { audio: "mp3", font: "ttf", video: "mp4" }[type];
      const file = { ...asset(`${name}.${ext}`), type };
      const program = compile(`define ${type}.${name} {\n  src = "override.${ext}"\n}\nscene start\n  A beat.\nend`, [file]);
      expect(playerAssets(program)[type]?.[name].src).toBe(`override.${ext}`);
    },
  );

  it.each(names)("does not warn that an explicitly included layer in %s was omitted", name => {
    const extra = asset(`${name}/extra.png`);
    const program = compile(`define layeredimage.${name} {\n  assets = { image.extra }\n}\nscene start\n  [[${name}]]\nend`, [asset(`${name}/90 body.png`), extra]);
    const image = resolveImageReference(program.assets, { $name: name });
    expect(resolveImageLayers(program.assets, image).map(layer => layer.src)).toEqual([extra.src]);
    expect(messages(program, extra.uri).filter(m => m.includes("no numeric ordering prefix"))).toEqual([]);
  });
});
