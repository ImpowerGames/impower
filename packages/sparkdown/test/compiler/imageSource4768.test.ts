import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const uri = "file:///project/main.sd";

const lines = (...rows: string[]) => [...rows, ""].join("\n");

const svg = (name: string, ...layers: string[]): File => ({
  uri: `file:///project/assets/${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  src: `/file:/local/assets/${name}.svg`,
  data: `<svg xmlns="http://www.w3.org/2000/svg">${layers.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
});

const FILES = [svg("mia", "face.happy default", "face.sad"), svg("mia@night", "face.happy default", "face.sad"), svg("paper", "sheet")];

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown", text }, ...FILES],
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

const reportsOf = (text: string, program = compile(text)) =>
  (program.diagnostics?.[uri] ?? []).map((diagnostic) => {
    const { start, end } = diagnostic.range;
    return { written: text.split("\n")[start.line]!.slice(start.character, end.character), message: reportText(diagnostic) };
  });

const inLayout = (...rows: string[]) => lines("layout hud {", ...rows.map((row) => `  ${row}`), "}", "scene start", "  Hello.", "end");

const BACKGROUND_WARNING = coded("options-on-background-image");

const propsOf = (text: string) => {
  const [node] = compile(text).sparkle?.layouts?.["hud"]?.children ?? [];
  return node?.kind === "element" ? node.props : undefined;
};

describe("an `image` element's `#src` takes a picture reference (I-4768)", () => {
  test("it holds the picture and compiles with no diagnostic", () => {
    for (const name of ["paper", "mia@night"]) {
      const text = inLayout(`image #src=image.${name}`);
      expect(reportsOf(text)).toEqual([]);
      expect(propsOf(text)).toEqual({ src: { kind: "literal", value: { $type: "image", $name: name } } });
    }
  });

  test("a picture the project does not have is reported as an inline background's is", () => {
    const [found, ...others] = reportsOf(inLayout("image #src=image.nosuch"));
    expect(others).toEqual([]);
    expect(found).toMatchObject({ written: "nosuch" });
    expect(found!.message).toMatch(/^unresolved-name .*"name":"nosuch"/);
    expect([found]).toEqual(reportsOf(inLayout("panel #background_image=image.nosuch")));
  });

  test.each([
    ["an option", ["image #src=image.mia:happy"], "mia:happy"],
    ["a variant and a group's option", ["image #src=image.mia@night:face.sad"], "mia@night:face.sad"],
    ["a class and another prop around it", ["image.wide #src=image.mia:face.sad #opacity=1"], "mia:face.sad"],
    ["a braced prop before it", ["image #opacity={1} #src=image.mia:face.sad"], "mia:face.sad"],
    ["a line of its own", ["image", "  #src=image.mia:face.sad"], "mia:face.sad"],
  ])("options get the background's warning: %s", (_, rows, written) => {
    expect(reportsOf(inLayout(...rows))).toEqual([{ written, message: BACKGROUND_WARNING }]);
  });

  test("options get the background's warning in a component too, and another element's `#src` does not", () => {
    const text = lines("component shelf {", "  image #src=image.mia:face.sad", "  embed #src=image.mia:face.sad", "}", "scene start", "  Hello.", "end");
    expect(reportsOf(text)).toEqual([{ written: "mia:face.sad", message: BACKGROUND_WARNING }]);
  });

  test("a `:` with no option after it is reported as an inline background's is", () => {
    const found = reportsOf(inLayout("image #src=image.mia:"));
    expect(found.map(({ written }) => written)).toEqual([":"]);
    expect(found).toEqual(reportsOf(inLayout("panel #background_image=image.mia:")));
  });

  test.each([
    ["the next line", ["  #src=image.mia:face.sad"]],
    ["the second wrapped line", ["  #opacity=1", "  #src=image.mia:face.sad"]],
    ["a wrapped line after a comment", ["  #opacity=1", "  -- the face", "  #width=10", "  #src=image.mia:face.sad"]],
    ["an unfinished option on the third", ["  #opacity=1", "  #width=10", "  #src=image.mia:"]],
  ])("the warning comes and goes as the element above a wrapped prop is renamed: %s", (_, wrapped) => {
    const script = { uri, type: "script", name: "main", ext: "sd", languageId: "sparkdown" };
    const textOf = (element: string) => inLayout(element, ...wrapped, "text");
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ ...script, version: 1, text: textOf("picture") }, ...FILES] });
    compiler.compile({ textDocument: { uri } });
    for (const [version, before, after, count] of [[2, "picture", "image", 1], [3, "image", "picture", 0]] as const) {
      const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 2 + before.length } };
      compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [{ range, text: after }] });
      const edited = reportsOf(textOf(after), compiler.compile({ textDocument: { uri } }).program);
      expect(edited).toEqual(reportsOf(textOf(after)));
      expect(edited).toHaveLength(count);
    }
  });

  test("a live value, a string and a URL get no warning", () => {
    for (const source of ["{image.mia:face.sad}", '"mia:face.sad"', "https://example.com/a.png", "a.png", '"black"']) {
      expect(reportsOf(inLayout(`image #src=${source}`)), source).toEqual([]);
    }
  });

  test.each([
    ["image.mia.face.sad", ".face.sad", coded("dot-before-picture-options")],
    ["image.mia-extra", "-extra", coded("unread-picture-text", { text: "-extra" })],
    ["image.mia:face.sad.extra", ".", coded("second-dot-in-picture-option", { option: "face.sad" })],
    ["image.mia::face.sad", ":", coded("unfinished-picture-option", { mark: ":" })],
    ["image.mia:face.sad-extra", "-extra", coded("unread-picture-text", { text: "-extra" })],
  ])("a mistyped `%s` is reported where it goes wrong", (value, written, message) => {
    const found = reportsOf(inLayout(`image #src=${value}`));
    expect(found.filter(({ message }) => message !== BACKGROUND_WARNING)).toEqual([{ written, message }]);
  });
});

describe("`#src` on another element is an attribute's text (I-4768)", () => {
  const ADDRESSES = [
    "image.paper",
    "image.mia:face.sad",
    "image.min.png",
    "image.foo:bar-baz",
    "image.example.com/a.png",
    "image.example:8080/a.png",
  ];

  test.each(ADDRESSES)("`%s`", (source) => {
    for (const rows of [[`picture #src=${source}`], ["picture", `  #src=${source}`], [`picture #opacity={1} #src=${source}`]]) {
      const text = inLayout(...rows);
      expect(propsOf(text)).toMatchObject({ src: { kind: "literal", value: source } });
      expect(reportsOf(text), rows.join("\n")).toEqual([]);
      expect(Object.keys(compile(text).context?.["filteredimage"] ?? {})).not.toContain("foo:bar");
    }
  });

  test("a file called `image.png`", () => {
    for (const rows of [["picture #src=image.png"], ["picture", "  #src=image.png"]]) {
      expect(propsOf(inLayout(...rows))).toEqual({ src: { kind: "literal", value: "image.png" } });
    }
    expect(reportsOf(inLayout("picture", "  #src=image.png"))).toEqual([]);
  });

  test("so is it on an element whose name begins with `image`", () => {
    for (const element of ["images", "image_box"]) {
      expect(propsOf(inLayout(`${element} #src=image.png`)), element).toEqual({ src: { kind: "literal", value: "image.png" } });
    }
  });

  test("so is it on an element inside an `image`", () => {
    expect(reportsOf(inLayout("image {", "  picture #src=image.mia:face.sad", "}"))).toEqual([]);
  });
});
