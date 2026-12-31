import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const MAIN = "file:///proj/main.sd";
const P = "file:///proj/assets/Images/Portraits";
const BASE = `${P}/ava.png`;
const MOUTH = `${P}/ava mouth.closed default.png`;
const LIDS = `${P}/ava lids.on.png`;

const BLINK = `define morph.blink {
  blend = "cut"
  keyframes {
    (from) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (to) {
      lids {
        state = "off"
      }
    }
  }
}
`;

const DOC = { width: 512, height: 768 };
const SMALL = { width: 480, height: 640 };
const EXIF = { unsized: "exif" };

const imageFile = (uri: string, size: object | undefined) => {
  const leaf = uri.slice(uri.lastIndexOf("/") + 1);
  return { uri, type: "image", name: leaf.slice(0, leaf.lastIndexOf(".")), ext: "png", src: `/src/${leaf}`, version: 1, ...size };
};

const compile = (morphs: string, sizes: Record<string, object | undefined>) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${morphs}\nscene start\n  [[ava]]\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
      ...Object.entries(sizes).map(([uri, size]) => imageFile(uri, size)),
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const layerReports = (program: ReturnType<typeof compile>) =>
  Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) =>
    uri === MAIN ? [] : list.map(({ code, severity, data }) => ({ uri, severity, ...(code ? { code, values: data?.values } : {}) })),
  );

const unchecked = (uri: string) => ({
  uri,
  severity: 3,
  code: "unchecked-layer-size",
  values: { file: uri.slice(uri.lastIndexOf("/") + 1), picture: "ava" },
});

describe("a layer file its host could not size because it carries Exif data (#2753)", () => {
  test("is reported as not checked, and its picture keeps its morph", () => {
    const program = compile(BLINK, { [BASE]: DOC, [MOUTH]: DOC, [LIDS]: EXIF });
    expect(layerReports(program)).toEqual([unchecked(LIDS)]);
    expect(program.morphs?.variants["ava"]).toHaveLength(1);
  });

  test("is reported when it is the bottom layer, and the other layers are not called odd", () => {
    const program = compile(BLINK, { [BASE]: EXIF, [MOUTH]: DOC, [LIDS]: SMALL });
    expect(layerReports(program)).toEqual([unchecked(BASE)]);
    expect(program.morphs?.variants["ava"]).toHaveLength(1);
  });

  test("does not hide the warning on another layer file of another size", () => {
    const program = compile(BLINK, { [BASE]: DOC, [MOUTH]: EXIF, [LIDS]: SMALL });
    expect(layerReports(program).sort((a, b) => a.severity! - b.severity!)).toEqual([{ uri: LIDS, severity: 2, code: "mismatched-layer-size", values: expect.objectContaining({ picture: "ava" }) }, unchecked(MOUTH)]);
    expect(program.morphs?.variants["ava"]).toBeUndefined();
  });

  test("is not asked for again, while a file with no answer yet is", () => {
    const program = compile(BLINK, { [BASE]: DOC, [MOUTH]: undefined, [LIDS]: EXIF });
    expect(program.imageSizeRequests).toEqual([MOUTH]);
  });

  test("is not reported when no morph fits the picture", () => {
    expect(layerReports(compile("", { [BASE]: DOC, [MOUTH]: DOC, [LIDS]: EXIF }))).toEqual([]);
  });
});
