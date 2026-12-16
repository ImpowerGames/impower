import { TreeCursor } from "@lezer/common";
import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/classes/SparkdownDocumentRegistry";
import { joinSparkleContinuations } from "../../src/compiler/lower/utils/sparkleContinuations";
import type { File } from "../../src/compiler/types/File";

vi.mock("../../src/compiler/lower/utils/sparkleContinuations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/lower/utils/sparkleContinuations")>();
  return { ...actual, joinSparkleContinuations: vi.fn(actual.joinSparkleContinuations) };
});

const NEWLINE = String.fromCharCode(10);
const lines = (...rows: string[]) => [...rows, ""].join(NEWLINE);
const uri = "file:///project/main.sd";

const UI_BOX: File = {
  uri: "file:///project/assets/ui_box.png",
  type: "image",
  name: "ui_box",
  ext: "png",
  src: "/file:/local/assets/ui_box.png",
};

const annotated = (source: string) => {
  const documents = new SparkdownDocumentRegistry(["references", "implicits"]);
  documents.set({ textDocument: { uri, text: source, version: 1, languageId: "sparkdown" } });
  return documents.annotations(uri);
};

const reads = (source: string, value: string) => {
  const start = source.indexOf(value);
  expect(start, value).toBeGreaterThanOrEqual(0);
  const found: { text: string; symbolIds?: string[]; selectors?: unknown; asset?: unknown }[] = [];
  for (const c = annotated(source).references.iter(); c.value; c.next()) {
    if (c.from < start || c.to > start + value.length) continue;
    const { symbolIds, selectors, asset } = c.value.type;
    found.push({
      text: source.slice(c.from, c.to),
      symbolIds,
      ...(selectors ? { selectors } : {}),
      ...(asset ? { asset } : {}),
    });
  }
  return found;
};

const pictureReads = (source: string, value: string) => reads(source, value).filter((read) => read.selectors || read.asset);

const implicits = (source: string) => {
  const found: string[] = [];
  for (const c = annotated(source).implicits.iter(); c.value; c.next()) {
    found.push(source.slice(c.from, c.to));
  }
  return found;
};

const missing = (source: string, files: File[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, name: "main", type: "script", ext: "sd", text: source, version: 1, languageId: "sparkdown" }, ...files],
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    const program = compiler.compile({ textDocument: { uri } }).program;
    return (program.diagnostics?.[uri] ?? [])
      .map((d) => ({
        message: typeof d.message === "string" ? d.message : d.message.value,
        line: d.range.start.line,
        text: source.split(NEWLINE)[d.range.start.line]!.slice(d.range.start.character, d.range.end.character),
      }))
      .filter((d) => d.message.startsWith("Cannot find image"));
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const IMAGE_TYPES = ["filtered_image", "layered_image", "image"];
const picture = (name: string) => ({
  text: name,
  symbolIds: IMAGE_TYPES.map((type) => `${type}.${name}`),
  selectors: [{ types: IMAGE_TYPES, name, displayType: "image" }],
});

const HOSTS: [string, string][] = [
  ["screen", lines("screen menu {", "  panel {", '    image "ui_box"', "    slot", "  }", "}", "scene start", "end")],
  ["component", lines("component card {", '  image "ui_box"', "}", "scene start", "end")],
  ["layout", lines("screen menu {", "  slot", "}", "layout title in menu {", '  image "ui_box"', "}", "scene start", "end")],
];

describe("an image element's content names a picture (#3360)", () => {
  test.each(HOSTS)("in a %s body it records a picture reference", (_host, source) => {
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
  });

  test("single-quoted content records the same reference", () => {
    const source = lines("component card {", "  image 'ui_box'", "}", "scene start", "end");
    expect(reads(source, "'ui_box'")).toEqual([picture("ui_box")]);
  });

  test("a classed image element's content records the same reference", () => {
    const source = lines("component card {", '  image.framed "ui_box"', "}", "scene start", "end");
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
  });

  describe("content with options", () => {
    const source = lines("component card {", '  image "ui_box:sad"', "}", "scene start", "end");

    test("records the picture it is drawn from at the picture's name", () => {
      expect(reads(source, '"ui_box:sad"')).toEqual([picture("ui_box")]);
    });

    test("declares no filtered picture implicitly", () => {
      expect(implicits(source)).toEqual([]);
    });

    test("is not warned about when its picture exists", () => {
      expect(missing(source, [UI_BOX])).toEqual([]);
    });

    test("is warned about once, at the picture's name, when its picture is missing", () => {
      expect(missing(source)).toEqual([{ message: "Cannot find image named `ui_box`", line: 1, text: "ui_box" }]);
    });
  });

  test("content on a continuation line records the reference of the image element it continues", () => {
    const source = lines("component card {", "  image #width=100", '    "ui_box"', "}", "scene start", "end");
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
    expect(missing(source)).toEqual([{ message: "Cannot find image named `ui_box`", line: 2, text: "ui_box" }]);
  });

  test("content on a continuation line in an indented body records the reference of the image element it continues", () => {
    const source = lines("component card", "  image #width=100", '    "ui_box"', "end", "scene start", "end");
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
  });

  test("content after several continuation lines records the reference of the image element they continue", () => {
    const source = lines("component card {", "  image #width=100", "    #height=50", '    "ui_box"', "}", "scene start", "end");
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
  });

  test("content continuing an image element inside a control block records its reference", () => {
    const source = lines("component card {", "  if busy then", "    image #width=100", '      "ui_box"', "  end", "}", "scene start", "end");
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
  });

  test.each([
    ["at the start of a body", lines("component card {", '  "ui_box"', "}", "scene start", "end")],
    ["after an image element's block", lines("component card {", '  image "frame" {', "    slot", "  }", '  "ui_box"', "}", "scene start", "end")],
  ])("a continuation line %s continues no element and names no picture", (_where, source) => {
    expect(pictureReads(source, '"ui_box"')).toEqual([]);
  });

  test("a body's continuation lines are joined once however many content strings they hold", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [`  text #id=t${i}`, `    "line ${i}"`]).flat();
    const source = lines("component card {", ...rows, "  image #width=100", '    "ui_box"', "}", "scene start", "end");
    vi.mocked(joinSparkleContinuations).mockClear();
    expect(reads(source, '"ui_box"')).toEqual([picture("ui_box")]);
    expect(vi.mocked(joinSparkleContinuations)).toHaveBeenCalledTimes(1);
  });

  test("finding a continuation's element walks no further than its body", () => {
    const script = (component: string[], tailLines: number) =>
      lines(...component, "scene start", ...Array.from({ length: tailLines }, (_, i) => `  Line ${i}.`), "end");
    const continued = ["component card {", "  image #width=100", '    "ui_box"', "}"];
    const sameLine = ["component card {", '  image "ui_box" #width=100', "}"];
    const steps = (source: string) => {
      const next = vi.spyOn(TreeCursor.prototype, "next");
      try {
        annotated(source);
        return next.mock.calls.length;
      } finally {
        next.mockRestore();
      }
    };
    const continuationSteps = (tailLines: number) => steps(script(continued, tailLines)) - steps(script(sameLine, tailLines));
    expect(continuationSteps(200)).toBe(continuationSteps(10));
  });

  test("a continuation line of another element inside an image element's block names no picture", () => {
    const source = lines("component card {", '  image "frame" {', "    text #color=white", '      "ui_box"', "  }", "}", "scene start", "end");
    expect(pictureReads(source, '"ui_box"')).toEqual([]);
    expect(missing(source, [{ ...UI_BOX, name: "frame", uri: "file:///project/assets/frame.png" }])).toEqual([]);
  });

  test.each([
    ["an element of another kind",lines("component card {", '  text "ui_box"', "}", "scene start", "end"), '"ui_box"'],
    ["empty content", lines("component card {", '  image ""', "}", "scene start", "end"), '""'],
    ["bound content", lines("component card {", '  image "{ui_box}"', "}", "scene start", "end"), '"{ui_box}"'],
  ])("%s names no picture", (_kind, source, value) => {
    expect(pictureReads(source, value)).toEqual([]);
    expect(missing(source)).toEqual([]);
  });

  test.each(HOSTS)("in a %s body a missing picture is warned about at its name", (_host, source) => {
    expect(missing(source)).toEqual([
      { message: "Cannot find image named `ui_box`", line: source.split(NEWLINE).findIndex((row) => row.includes('"ui_box"')), text: "ui_box" },
    ]);
    expect(missing(source, [UI_BOX])).toEqual([]);
  });
});

describe("a head prop's asset path names a picture (#3360)", () => {
  const source = lines("component card {", "  panel #background_image=image.ui_box {", "    slot", "  }", "}", "scene start", "end");

  test("records what a style block's asset path records", () => {
    const style = lines("define style.card {", "  background_image = image.ui_box", "}");
    const expected = [
      { text: "image", symbolIds: [".image", "image"] },
      { text: "ui_box", symbolIds: ["image.ui_box"], asset: { types: ["image"], name: "ui_box", typed: true } },
    ];
    expect(reads(style, "image.ui_box").filter((read) => read.symbolIds)).toEqual(expected);
    expect(reads(source, "image.ui_box")).toEqual(expected);
  });

  test("a missing picture is warned about at its name", () => {
    expect(missing(source)).toEqual([{ message: "Cannot find image named `ui_box`", line: 1, text: "ui_box" }]);
    expect(missing(source, [UI_BOX])).toEqual([]);
  });

  test("declares no filtered picture implicitly", () => {
    expect(implicits(source)).toEqual([]);
  });

  test("the hyphenated prop name records the same reference", () => {
    const hyphen = lines("component card {", "  panel #background-image=image.ui_box {", "    slot", "  }", "}", "scene start", "end");
    expect(reads(hyphen, "image.ui_box")).toEqual(reads(source, "image.ui_box"));
  });

  test.each([
    ["a quoted path", '"image.ui_box"'],
    ["a bare name", "ui_box"],
    ["a path to a non-image asset", "audio.ui_box"],
  ])("%s names no image asset", (_kind, value) => {
    const other = lines("component card {", `  panel #background_image=${value} {`, "    slot", "  }", "}", "scene start", "end");
    expect(pictureReads(other, value)).toEqual([]);
    expect(missing(other)).toEqual([]);
  });
});
