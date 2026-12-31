import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import type { File } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const NEWLINE = String.fromCharCode(10);
const lines = (...rows: string[]) => [...rows, ""].join(NEWLINE);
const uri = "file:///project/main.sd";

const BLACK: File = {
  uri: "file:///project/assets/black.png",
  type: "image",
  name: "black",
  ext: "png",
  src: "/file:/local/assets/black.png",
};

const compile = (source: string, files: File[] = []) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, name: "main", type: "script", ext: "sd", text: source, version: 1, languageId: "sparkdown" }, ...files],
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return compiler.compile({ textDocument: { uri } }).program;
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const missing = (source: string, files: File[] = []) =>
  (compile(source, files).diagnostics?.[uri] ?? [])
    .map((d) => (reportText(d)))
    .filter((message) => isUnresolved(message, "image"));

const GRADIENT = "linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.5) 25%, rgba(0, 0, 0, 1) 100%)";

const component = (value: string) => lines("replace component card {", `  image "${value}"`, "}", "scene start", "end");
const style = (value: string) => lines(`override style.card { image = "${value}" }`, "scene start", "end");

describe("image content the engine draws as CSS (#3631)", () => {
  test.each(["black", "Black", "transparent", "#000000", "#fff", GRADIENT, "rgba(0, 0, 0, 0.5)", "none"])(
    "component image %s reports no missing picture",
    (value) => {
      expect(missing(component(value))).toEqual([]);
    },
  );

  test.each(["black", "#000000", GRADIENT])("style image = %s reports no missing picture", (value) => {
    expect(missing(style(value))).toEqual([]);
  });

  test("a misspelled plain name is still reported", () => {
    expect(missing(component("blak"))).toEqual([coded("unresolved-name", { type: "image", name: "blak" })]);
    expect(missing(style("blak"))).toEqual([coded("unresolved-name", { type: "image", name: "blak" })]);
  });

  test.each(["#12", "#zzzzzz", "#12345"])("a malformed hex colour %s is still reported", (value) => {
    expect(missing(component(value))).toEqual([coded("unresolved-name", { type: "image", name: value })]);
    expect(missing(style(value))).toEqual([coded("unresolved-name", { type: "image", name: value })]);
  });

  test("a picture named like a colour still resolves and is not reported", () => {
    expect(missing(component("black"), [BLACK])).toEqual([]);
    const source = component("black");
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri, text: source, version: 1, languageId: "sparkdown" } });
    const start = source.indexOf("black");
    const ids: string[] = [];
    for (const c = documents.annotations(uri).references.iter(); c.value; c.next()) {
      if (c.from === start) ids.push(...(c.value.type.symbolIds ?? []));
    }
    expect(ids).toContain("image.black");
  });

  test("CSS functions and hex colours record no picture reference", () => {
    for (const value of [GRADIENT, "#000000"]) {
      const source = component(value);
      const documents = new SparkdownDocumentRegistry(["references"]);
      documents.set({ textDocument: { uri, text: source, version: 1, languageId: "sparkdown" } });
      const start = source.indexOf(value);
      const ids: string[] = [];
      for (const c = documents.annotations(uri).references.iter(); c.value; c.next()) {
        if (c.from >= start && c.to <= start + value.length) ids.push(...(c.value.type.symbolIds ?? []));
      }
      expect(ids, value).toEqual([]);
    }
  });
});
