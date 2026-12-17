import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";
const DEFINITIONS = "inmemory:///definitions.sd";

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
  return { compiler, compile, replace, texts };
};

type Program = ReturnType<ReturnType<typeof openProject>["compile"]>;

const results = (program: Program) => ({
  diagnostics: program.diagnostics ?? {},
  context: program.context,
  styleImages: program.styleImages,
});

const cold = (session: ReturnType<typeof openProject>) =>
  results(openProject(session.texts.get(URI)!, session.texts.get(DEFINITIONS)).compile());

const STYLES = ['const pic = "bg"', "", "define style.card {", "  image = pic", "}", "", "define style.other {", '  color = "red"', "}", ""];
const STORY = ["scene main", "  A CRASH of thunder.", "end", ""];

describe("a story edit keeps the context base when no context statement changed (#3598)", () => {
  test("a one-file project reuses its style record and style images across a story edit, and evaluates them again after a style edit", () => {
    const session = openProject([...STYLES, ...STORY].join("\n"));
    const first = session.compile();
    const coldWork = session.compiler.validationWorkStats["populateStyleImages"]!;
    expect(coldWork.evaluated).toBeGreaterThan(0);
    expect(first.styleImages?.["card"]).toEqual({ always: true });

    session.replace("thunder", "lightning");
    const edited = session.compile();
    expect(edited.context?.["style"]).toBe(first.context?.["style"]);
    expect(session.compiler.contextBaseBuilds).toBe(1);
    expect(session.compiler.validationWorkStats["populateStyleImages"]).toMatchObject({ evaluated: 0, reused: coldWork.evaluated });
    expect(results(edited)).toEqual(cold(session));

    session.replace('color = "red"', 'color = "blue"');
    const recolored = session.compile();
    expect(session.compiler.contextBaseBuilds).toBe(2);
    expect(recolored.context?.["style"]).not.toBe(edited.context?.["style"]);
    expect(session.compiler.validationWorkStats["populateStyleImages"]!.evaluated).toBe(coldWork.evaluated);
    expect(results(recolored)).toEqual(cold(session));

    session.replace('"bg"', '"none"');
    const restyled = session.compile();
    expect(session.compiler.validationWorkStats["populateStyleImages"]!.evaluated).toBe(coldWork.evaluated);
    expect(restyled.context?.["style"]).not.toBe(recolored.context?.["style"]);
    expect(restyled.styleImages?.["card"]).toEqual({});
    expect(results(restyled)).toEqual(cold(session));
  });

  test.each([
    ["a longer word", "lightning"],
    ["a word of the same length", "whistle"],
  ])("a story edit above the context statements to %s matches a fresh compile", (_name, word) => {
    const session = openProject([...STORY, ...STYLES].join("\n"));
    session.compile();
    session.replace("thunder", word);
    expect(results(session.compile())).toEqual(cold(session));
  });

  test("a same-length edit between two context statements rebuilds the context base", () => {
    const session = openProject(['define style.first { color = "red" }', "local a = 1", 'define style.second { color = "blue" }', ""].join("\n"));
    const first = session.compile();
    session.replace("local a = 1", "local b = 1");
    const edited = session.compile();
    expect(session.compiler.contextBaseBuilds).toBe(2);
    expect(edited.context?.["style"]).not.toBe(first.context?.["style"]);
    expect(results(edited)).toEqual(cold(session));
  });

  test.each([
    [
      "renames a function a define calls",
      ["define character.hero {", '  name = "Hero"', "  function greet()", "    return helper()", "  end", "}", "", "function helper()", '  return "hi"', "end", ""],
      ["function helper()", "function other1()"],
    ],
    [
      "renames a local a define reads",
      ["define character.hero {", '  name = "Hero"', "  function greet()", "    return x", "  end", "}", "", "local x = 1", ""],
      ["local x = 1", "local y = 1"],
    ],
  ])("an edit below a define that %s rebuilds the context base", (_name, lines, [find, by]) => {
    const session = openProject(lines.join("\n"));
    session.compile();
    session.replace(find!, by!);
    const edited = session.compile();
    expect(session.compiler.contextBaseBuilds).toBe(2);
    expect(results(edited)).toEqual(cold(session));
  });

  test("a small script keeps its context base across a dialogue edit", () => {
    const session = openProject(
      ['define character.hero { name = "Hero" }', "", "scene start", ":", "  Action line.", "hero:", "  Line one of dialogue.", "end", ""].join("\n"),
    );
    const first = session.compile();
    session.replace("Line one of dialogue.", "Line one of dialogue, rewritten.");
    const edited = session.compile();
    expect(session.compiler.contextBaseBuilds).toBe(1);
    expect(edited.contextRevision).toBe(first.contextRevision);
    expect(results(edited)).toEqual(cold(session));
  });

  test("a project with styles in a separate file keeps its style record across a story edit", () => {
    const session = openProject(STORY.join("\n"), STYLES.join("\n"));
    const first = session.compile();
    session.replace("thunder", "lightning");
    const edited = session.compile();
    expect(edited.context?.["style"]).toBe(first.context?.["style"]);
    expect(session.compiler.contextBaseBuilds).toBe(1);
    expect(results(edited)).toEqual(cold(session));
  });
});
