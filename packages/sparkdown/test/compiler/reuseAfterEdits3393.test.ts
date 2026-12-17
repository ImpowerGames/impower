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

  test("a story edit reuses the style images when a style reads a variable, and a change to that variable finds again the images of the one style that reads it", () => {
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
    expect(session.compiler.validationWorkStats["populateStyleImages"]!.evaluated).toBe(1);
    expect(changed.styleImages?.["card"]).toEqual({});
  });

  const PREVIEWS: readonly (readonly [label: string, path: string, find: string, by: string, again: Record<string, number>])[] = [
    ["a portrait in the edited scene", "main.sd", "[[hero_concerned:gloves]]", "[[hero_tired:gloves]]", {}],
    [
      "a story line in another scene",
      "scripts/surface.sd",
      "The count stands at {trust}.",
      "The count sits at {trust}.",
      { sceneAssetCaptures: 1, populateSceneAssets: 1, flowRuns: 1 },
    ],
    ["a morph definition", "scripts/definitions.sd", 'unless = "mouth.teeth"', 'unless = "mouth.closed"', {}],
  ];

  const storyEditAfter = (preview?: (typeof PREVIEWS)[number]) => {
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
    const change = (uri: string, find: string, by: string) => {
      const text = (files.find((file) => file.uri === uri) as { text: string }).text;
      const from = text.lastIndexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      return { range: { start: positionOf(text, from), end: positionOf(text, from + find.length) }, text: by };
    };
    if (preview) {
      const [, path, find, by] = preview;
      const uri = `${ROOT}${path}`;
      quiet(() =>
        compiler.previewCompile({
          root: { uri: MAIN },
          textDocument: { uri, version: 1 },
          contentChanges: [change(uri, find, by)],
          startFrom: { file: MAIN, line: 0 },
        } as never),
      );
    }
    compiler.updateDocument({ textDocument: { uri: MAIN, version: 2 }, contentChanges: [change(MAIN, "A CRASH of thunder.", "A CRASH of lightning.")] });
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    return Object.fromEntries(Object.entries(compiler.validationWorkStats).map(([pass, work]) => [pass, work.evaluated]));
  };

  test("a story edit with no preview before it reuses every populate result", () => {
    const plain = storyEditAfter();
    expect(plain["buildContext"]).toBe(0);
    expect(plain["populateImageThings"]).toBe(0);
    expect(plain["populateEngineChannels"]).toBe(0);
    expect(plain["populateStyleImages"]).toBe(0);
    expect(plain["populateSceneAssets"]).toBe(1);
  });

  test.each(PREVIEWS)(
    "after a preview of %s, a story edit evaluates what it would with no preview, apart from capturing again a previewed scene it did not edit",
    (...preview) => {
      const plain = storyEditAfter();
      const again = preview[4];
      expect(storyEditAfter(preview)).toEqual(
        Object.fromEntries(Object.entries(plain).map(([pass, evaluated]) => [pass, evaluated + (again[pass] ?? 0)])),
      );
    },
  );

  test("a type the definitions add with no built-in entries keeps its layered map across story edits and previews", () => {
    const definitions = ["define image.hero {", "}", ""].join("\n");
    const text = ["scene start", "  [[hero:happy]]", "  Hello world.", "end", ""].join("\n");
    const script = (uri: string, name: string, body: string) => ({ uri, type: "script", name, ext: "sd", text: body, version: 1, languageId: "sparkdown" });
    const compiler = new SparkdownCompiler();
    compiler.configure({ useBuiltinsPrelude: false, files: [script(URI, "main", text), script(DEFINITIONS, "definitions", definitions)] as never });
    const compile = () => quiet(() => compiler.compile({ textDocument: { uri: URI } })).program;
    let current = text;
    let version = 1;
    const change = (find: string, by: string) => {
      const from = current.indexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      return {
        edit: { range: { start: positionOf(current, from), end: positionOf(current, from + find.length) }, text: by },
        after: current.slice(0, from) + by + current.slice(from + find.length),
      };
    };
    const apply = (find: string, by: string) => {
      const { edit, after } = change(find, by);
      compiler.updateDocument({ textDocument: { uri: URI, version: ++version }, contentChanges: [edit] });
      current = after;
      return compile();
    };
    const first = compile().context?.["filtered_image"];
    expect(first).toBeDefined();
    expect(apply("Hello world.", "Hello earth.").context?.["filtered_image"]).toBe(first);
    expect(compiler.validationWorkStats["populateEngineChannels"]?.evaluated).toBe(0);
    quiet(() =>
      compiler.previewCompile({
        root: { uri: URI },
        textDocument: { uri: URI, version },
        contentChanges: [change("[[hero:happy]]", "[[hero:sad]]").edit],
        startFrom: { file: URI, line: 0 },
      } as never),
    );
    expect(apply("Hello earth.", "Hello mars.").context?.["filtered_image"]).toBe(first);
    expect(compiler.validationWorkStats["populateEngineChannels"]?.evaluated).toBe(0);
  });
});
