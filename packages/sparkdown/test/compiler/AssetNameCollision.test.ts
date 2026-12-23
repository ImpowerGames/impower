import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";

const MAIN_URI = "file://proj/main.sd";
const COLLISION_HINT = "Asset name";

const msg = (d: any): string =>
  typeof d?.message === "string" ? d.message : (d?.message?.value ?? "");

const collisionsOn = (program: any, uri: string): any[] =>
  (program.diagnostics?.[uri] ?? []).filter((d: any) =>
    msg(d).includes(COLLISION_HINT),
  );

const assetFile = (uri: string, type = "image"): File => {
  const base = uri.split("/").slice(-1)[0]!;
  const dot = base.lastIndexOf(".");
  return {
    uri,
    type,
    name: dot >= 0 ? base.slice(0, dot) : base,
    ext: dot >= 0 ? base.slice(dot + 1) : "",
    src: `${uri}?v=1`,
  };
};

const scriptFile = (uri: string): File => {
  const base = uri.split("/").slice(-1)[0]!;
  return {
    uri,
    type: "script",
    name: base.replace(/\.sd$/, ""),
    ext: "sd",
    text: "",
    version: 1,
    languageId: "sparkdown",
  };
};

function compileWithFiles(extra: File[]) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [scriptFile(MAIN_URI), ...extra],
  });
  return compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
}

describe("asset name collision diagnostic (flat asset namespace)", () => {
  it("warns once, on the first file, when two unreferenced assets in different folders share a basename", () => {
    const a = "file://proj/backgrounds/forest.png";
    const b = "file://proj/flashbacks/forest.png";
    const program = compileWithFiles([assetFile(a), assetFile(b)]);
    expect(collisionsOn(program, a)).toHaveLength(1);
    expect(collisionsOn(program, b)).toHaveLength(0);
    expect(msg(collisionsOn(program, a)[0])).toContain("forest");
  });

  it("does NOT warn for assets with distinct basenames", () => {
    const a = "file://proj/backgrounds/forest.png";
    const b = "file://proj/backgrounds/desert.png";
    const program = compileWithFiles([assetFile(a), assetFile(b)]);
    expect(collisionsOn(program, a)).toHaveLength(0);
    expect(collisionsOn(program, b)).toHaveLength(0);
  });

  it("does NOT warn for a single asset (no collision)", () => {
    const a = "file://proj/backgrounds/forest.png";
    const program = compileWithFiles([assetFile(a)]);
    expect(collisionsOn(program, a)).toHaveLength(0);
  });

  it("warns once across THREE colliding assets, naming the others", () => {
    const a = "file://proj/a/forest.png";
    const b = "file://proj/b/forest.png";
    const c = "file://proj/c/forest.png";
    const program = compileWithFiles([assetFile(a), assetFile(b), assetFile(c)]);
    expect(collisionsOn(program, a)).toHaveLength(1);
    expect(collisionsOn(program, a)[0].relatedInformation.map((info: any) => info.location.uri)).toEqual([b, c]);
    expect(collisionsOn(program, b)).toHaveLength(0);
    expect(collisionsOn(program, c)).toHaveLength(0);
  });

  it("does NOT warn for two scripts sharing a basename (scripts are path-keyed)", () => {
    const a = "file://proj/chapters/intro.sd";
    const b = "file://proj/acts/intro.sd";
    const program = compileWithFiles([scriptFile(a), scriptFile(b)]);
    expect(collisionsOn(program, a)).toHaveLength(0);
    expect(collisionsOn(program, b)).toHaveLength(0);
  });

  it("warns only within a type (an image and an audio sharing a basename do NOT collide)", () => {
    const img = "file://proj/forest.png";
    const aud = "file://proj/forest.mp3";
    const program = compileWithFiles([
      assetFile(img, "image"),
      assetFile(aud, "audio"),
    ]);
    expect(collisionsOn(program, img)).toHaveLength(0);
    expect(collisionsOn(program, aud)).toHaveLength(0);
  });
});
