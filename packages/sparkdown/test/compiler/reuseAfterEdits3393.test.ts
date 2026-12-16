import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";
const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const DEFINITIONS = "inmemory:///definitions.sd";

const openProject = (text: string, definitions?: string) => {
  const compiler = new SparkdownCompiler();
  const script = (uri: string, name: string, text: string) => ({ uri, type: "script", name, ext: "sd", text, version: 1, languageId: "sparkdown" });
  compiler.configure({
    files: [script(URI, "main", text), ...(definitions === undefined ? [] : [script(DEFINITIONS, "definitions", definitions)])] as never,
  });
  const texts = new Map([[URI, text], ...(definitions === undefined ? [] : [[DEFINITIONS, definitions] as const])]);
  let version = 1;
  const compile = () => quiet(() => compiler.compile({ textDocument: { uri: URI } })).program;
  const replace = (find: string, by: string, uri = URI) => {
    const current = texts.get(uri)!;
    const from = current.indexOf(find);
    expect(from).toBeGreaterThanOrEqual(0);
    compiler.updateDocument({
      textDocument: { uri, version: ++version },
      contentChanges: [{ range: { start: positionOf(current, from), end: positionOf(current, from + find.length) }, text: by }],
    });
    texts.set(uri, current.slice(0, from) + by + current.slice(from + find.length));
  };
  return { compiler, compile, replace, text: () => texts.get(URI)! };
};

const shown = (program: ReturnType<ReturnType<typeof openProject>["compile"]>) =>
  (program.diagnostics?.[URI] ?? [])
    .map((d) => `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character} ${typeof d.message === "string" ? d.message : d.message.value}`)
    .sort();

const fresh = (text: string) => shown(openProject(text).compile());

describe("project results reused across edits keep their inputs whole (#3393)", () => {
  test("an edit above a layout whose variant-limited element holds expressions compiles in strict mode as a fresh compile does", () => {
    const session = openProject(
      [
        "store count = 0",
        "",
        "scene main",
        "  Hello.",
        "end",
        "",
        "layout phone {",
        "  dialogue #variant=receive {",
        '    text "{count}"',
        '    button "Go" @click={ count = count + 1 }',
        "  }",
        "}",
        "",
        "layout tablet {",
        "  dialogue #variant=receive { text }",
        "}",
        "",
      ].join("\n"),
    );
    session.compile();
    session.replace("  Hello.\n", "  Hello.\n  Hello again.\n");
    const program = session.compile();
    expect(shown(program).filter((line) => line.includes("read only"))).toEqual([]);
    expect(shown(program)).toEqual(fresh(session.text()));
    expect(shown(program).filter((line) => line.includes("could open"))).toHaveLength(2);
  });

  test("an edit to one layout checks again only the variant claims that layout makes", () => {
    const session = openProject(
      [
        "scene main",
        "  Hello.",
        "end",
        "",
        "layout a {",
        "  dialogue #variant=v1 { text }",
        "}",
        "",
        "layout b {",
        "  dialogue #variant=v1 { text }",
        "}",
        "",
        "layout c {",
        "  dialogue #variant=v2 { text }",
        "}",
        "",
      ].join("\n"),
    );
    session.compile();
    const cold = session.compiler.validationWorkStats["variant-layouts"]!;
    expect(cold.evaluated).toBeGreaterThanOrEqual(2);
    session.replace("dialogue #variant=v2 { text }", "dialogue #variant=v2 { text\n    box }");
    const program = session.compile();
    expect(session.compiler.validationWorkStats["variant-layouts"]).toMatchObject({ evaluated: 1, reused: cold.evaluated - 1 });
    expect(shown(program)).toEqual(fresh(session.text()));
  });

  test("a story edit reuses the style images when a style reads a variable, and a change to that variable finds them again", () => {
    const session = openProject(
      ["scene main", "  A CRASH of thunder.", "end", ""].join("\n"),
      ['const pic = "bg"', "", "define style.card {", "  image = pic", "}", "", "define style.other {", '  color = "red"', "}", ""].join("\n"),
    );
    const cold = session.compile();
    const coldWork = session.compiler.validationWorkStats["populateStyleImages"]!;
    expect(coldWork.evaluated).toBeGreaterThan(0);
    expect(cold.styleImages?.["card"]).toEqual({ always: true });
    session.replace("thunder", "lightning");
    session.compile();
    expect(session.compiler.validationWorkStats["populateStyleImages"]).toMatchObject({ evaluated: 0, reused: coldWork.evaluated });
    session.replace('"bg"', '"none"', DEFINITIONS);
    const changed = session.compile();
    expect(session.compiler.validationWorkStats["populateStyleImages"]!.evaluated).toBe(coldWork.evaluated);
    expect(changed.styleImages?.["card"]).toEqual({});
  });

  test("a preview compile leaves the populate results a later story edit reuses", () => {
    const storyEditAfter = (withPreview: boolean) => {
      const files = [...buildPreviewFixture().files].map(([path, text]) => {
        const leaf = path.slice(path.lastIndexOf("/") + 1);
        const name = leaf.slice(0, leaf.lastIndexOf("."));
        const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
        return ext === "svg"
          ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
          : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
      });
      const compiler = new SparkdownCompiler();
      compiler.configure({ files: files as never });
      quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
      const mainText = (files.find((file) => file.uri === MAIN) as { text: string }).text;
      const change = (find: string, by: string) => {
        const from = mainText.lastIndexOf(find);
        return { range: { start: positionOf(mainText, from), end: positionOf(mainText, from + find.length) }, text: by };
      };
      if (withPreview) {
        quiet(() =>
          compiler.previewCompile({
            root: { uri: MAIN },
            textDocument: { uri: MAIN, version: 1 },
            contentChanges: [change("[[hero_concerned:gloves]]", "[[hero_tired:gloves]]")],
            startFrom: { file: MAIN, line: 0 },
          } as never),
        );
      }
      compiler.updateDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [change("A CRASH of thunder.", "A CRASH of lightning.")] });
      quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
      const stats = compiler.validationWorkStats;
      return Object.fromEntries(
        ["populateImageThings", "populateEngineChannels", "populateStyleImages", "populateSceneAssets", "warnSharedLuauNames"].map((pass) => [
          pass,
          stats[pass]?.evaluated,
        ]),
      );
    };
    const plain = storyEditAfter(false);
    expect(plain["populateImageThings"]).toBe(0);
    expect(plain["populateEngineChannels"]).toBe(0);
    expect(storyEditAfter(true)).toEqual(plain);
  });
});
