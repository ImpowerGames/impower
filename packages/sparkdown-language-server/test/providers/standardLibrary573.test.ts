import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { STDLIB_CONSTANT_NAMES, STDLIB_SIGNATURES } from "@impower/sparkdown/src/program/stdlib/StdLibSignatures";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test, vi } from "vitest";
import { CompletionItemKind, CompletionItemTag } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { compileProject, complete, labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const inMain = (body: string) => `function main()\n  ${body}\nend\n`;

const LIBRARIES = ["table", "math", "string"];

const count = (labels: string[], label: string) => labels.filter((each) => each === label).length;

const publicMembers = (library: string, paths: Iterable<string>) =>
  [...paths]
    .filter((path) => path.startsWith(`${library}.`))
    .map((path) => path.slice(library.length + 1))
    .filter((name) => !name.includes("."));

const labelsBesideScript = (source: string, otherText: string, otherFirst: boolean) => {
  const uri = "file:///proj/main.sd";
  const offset = source.indexOf("@1");
  const files: [string, string][] = [[uri, source.replace("@1", "")], ["file:///proj/other.sd", otherText]];
  if (otherFirst) files.reverse();
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  for (const [each, text] of files) {
    documents.set({ textDocument: { uri: each, text, version: 1, languageId: "sparkdown" } });
  }
  const scripts = new Map(files.map(([each]) => [each, {
    annotations: documents.annotations(each),
    tree: documents.tree(each),
    read: (from: number, to: number) => documents.get(each)!.read(from, to),
  }]));
  const document = documents.get(uri)!;
  const items = getCompletions(document, documents.tree(uri), scripts, undefined, undefined, document.positionAt(offset), undefined);
  return (items ?? []).map(({ label }) => label);
};

const shownOrder = (source: string) =>
  [...complete(source).items]
    .sort((a, b) => (a.sortText! < b.sortText! ? -1 : a.sortText! > b.sortText! ? 1 : 0))
    .map(({ label }) => label);

describe("the standard library's names (I-573)", () => {
  test.each([
    ["an empty statement", inMain("@1")],
    ["a typed word", inMain("ta@1")],
    ["a value", inMain("local a = @1")],
    ["a condition", inMain("if @1 then\n  end")],
    ["a call's argument", inMain("print(@1)")],
    ["a stored value", "store a = @1\n"],
    ["an interpolation in story text", "scene s\n  Hello {@1}.\nend\n"],
    ["a method of a define", "define weapon {\n  function swing()\n    @1\n  end\n}\n"],
  ])("are offered in %s", (_name, source) => {
    expect(labelsAt(source)).toEqual(expect.arrayContaining([...LIBRARIES, "print", "pairs"]));
  });

  test.each([
    ["the name of a new local", inMain("local @1")],
    ["a loop's variable", inMain("for @1")],
    ["a comment", inMain("-- @1")],
    ["a string", inMain('local a = "@1"')],
    ["a divert", "scene s\n  -> @1\nend\n"],
    ["story text", "scene s\n  ma@1\nend\n"],
  ])("are not offered in %s", (_name, source) => {
    const labels = labelsAt(source);
    for (const name of [...LIBRARIES, "print"]) expect(labels).not.toContain(name);
  });

  test("leave out the names only the compiler writes", () => {
    expect(labelsAt(inMain("@1")).filter((label) => label.startsWith("__"))).toEqual([]);
  });

  test.each([
    ["an empty line of a function", "\n  @1", ["local", "if", "for", "return"]],
    ["a value", "\n  local a = @1", ["true", "nil", "not", "function"]],
  ])("come after the script's own names and the keywords in %s", (_name, body, keywords) => {
    const own = ["gold", "LIMIT", "work", "weapon", "mine", "place"];
    const labels = shownOrder(
      `store gold = 1\nconst LIMIT = 2\nfunction work()\nend\ndefine weapon {\n  damage = 1\n}\nscene place\n  Hello.\nend\nfunction main(mine)${body}\nend\n`,
    );
    const library = [...LIBRARIES, "print", "tostring"];
    expect(labels).toEqual(expect.arrayContaining([...own, ...keywords, ...library]));
    const places = (names: string[]) => names.map((name) => labels.indexOf(name));
    expect(Math.max(...places(own))).toBeLessThan(Math.min(...places(keywords)));
    expect(Math.max(...places(keywords))).toBeLessThan(Math.min(...places(library)));
  });

  test("give way to a script's own name", () => {
    const { labels, detail } = complete(`store math = 1\nfunction main(table)\n  local string = 2\n  @1\nend\n`);
    for (const name of LIBRARIES) expect(count(labels, name), name).toBe(1);
    expect(detail("math")).toBe("var");
    expect(detail("table")).toBe("param");
    expect(detail("string")).toBe("var");
  });
});

describe("the standard library's members (I-573)", () => {
  test.each(LIBRARIES)("%s offers everything the runtime's table lists for it", (library) => {
    const { labels } = complete(inMain(`local a = ${library}.@1`));
    const listed = [...publicMembers(library, STDLIB_SIGNATURES.keys()), ...publicMembers(library, STDLIB_CONSTANT_NAMES)];
    expect(labels.sort()).toEqual(listed.sort());
  });

  test("a colon offers only functions", () => {
    const labels = labelsAt(inMain("math:@1"));
    expect(labels).toContain("floor");
    expect(labels).not.toContain("pi");
  });

  test("a library inside another is offered, then its own functions", () => {
    expect(labelsAt(inMain("debug.@1")).sort()).toEqual(["console", "info", "traceback"]);
    expect(labelsAt(inMain("debug.console.@1")).sort()).toEqual(["close", "open"]);
    expect(labelsAt(inMain("debug:@1")).sort()).toEqual(["info", "traceback"]);
  });

  test("the names a story counts by are offered", () => {
    expect(labelsAt("scene s\n  Seen {count.@1}\nend\n").sort()).toEqual(["choices", "turns", "visited", "visits"]);
  });

  test("a function's own members are none", () => {
    expect(labelsAt(inMain("table.insert.@1"))).toEqual([]);
    expect(labelsAt(inMain("print.@1"))).toEqual([]);
  });

  test("deprecated functions are listed after the others", () => {
    const { items } = complete(inMain("table.@1"));
    const firstDeprecated = items.findIndex((item) => item.tags);
    expect(firstDeprecated).toBeGreaterThan(0);
    expect(items.slice(firstDeprecated).every((item) => item.tags)).toBe(true);
  });

  test("a deprecated function is marked", () => {
    const { items } = complete(inMain("math.@1"));
    const item = (label: string) => items.find((each) => each.label === label);
    expect(item("pow")?.tags).toEqual([CompletionItemTag.Deprecated]);
    expect(item("floor")?.tags).toBeUndefined();
    expect(item("floor")?.kind).toBe(CompletionItemKind.Function);
    expect(item("pi")?.kind).toBe(CompletionItemKind.Constant);
  });

  test("accepting one replaces the whole typed name", () => {
    const { items } = complete(inMain("table.in@1sert"));
    expect(items.find((each) => each.label === "insert")?.textEdit).toEqual({
      range: { start: { line: 1, character: 8 }, end: { line: 1, character: 14 } },
      newText: "insert",
    });
  });

  test.each([
    ["a stored global", "store table = { mine = 1 }\nfunction main()\n  return table.@1\nend\n", ["mine"]],
    ["a local", inMain("local table = { mine = 1 }\n  return table.@1"), ["mine"]],
    ["a parameter", "function main(table)\n  return table.@1\nend\n", []],
    ["a define", "define table {\n  mine = 1\n}\nfunction main()\n  return table.@1\nend\n", ["mine"]],
    ["a scene's parameter", "scene s(table)\n  Hello {table.@1}\nend\n", []],
  ])("give way to %s of the library's name", (_name, source, expected) => {
    expect(labelsAt(source)).toEqual(expected);
  });

  describe.each([".", ":"])("after table%s", (operator) => {
    const use = `table${operator}@1`;
    const main = `function main()\n  ${use}\nend\n`;

    test.each([
      ["a local", `function main()\n  local table = {}\n  ${use}\nend\n`],
      ["a local function", `function main()\n  local function table()\n  end\n  ${use}\nend\n`],
      ["a parameter", `function main(table)\n  ${use}\nend\n`],
      ["a scene's parameter", `scene s(table)\n  Hello {${use}}\nend\n`],
      ["a branch's parameter", `scene s\n  branch b(table)\n    Hello {${use}}\n  end\nend\n`],
      ["a store", `store table = {}\n${main}`],
      ["a const", `const table = {}\n${main}`],
      ["a function", `function table()\nend\n${main}`],
      ["a define", `define table {\n  mine = 1\n}\n${main}`],
    ])("%s of the library's name hides the library", (_name, source) => {
      expect(labelsAt(source)).not.toContain("insert");
      expect(labelsAt(source.replace(/table(?![.:])/g, "tables"))).toContain("insert");
    });

    test.each([
      ["a store", "store table = {}\n"],
      ["a const", "const table = {}\n"],
      ["a function", "function table()\nend\n"],
      ["a define", "define table {\n  mine = 1\n}\n"],
    ])("%s of the library's name in another script hides the library", (_name, other) => {
      for (const otherFirst of [false, true]) {
        expect(labelsBesideScript(main, other, otherFirst)).not.toContain("insert");
      }
    });

    test.each([
      ["a local", "function other()\n  local table = {}\nend\n"],
      ["a local function", "function other()\n  local function table()\n  end\nend\n"],
      ["a parameter", "function other(table)\nend\n"],
      ["a scene's parameter", "scene other(table)\n  Hello.\nend\n"],
    ])("%s of the library's name in another script does not hide the library", (_name, other) => {
      for (const otherFirst of [false, true]) {
        expect(labelsBesideScript(main, other, otherFirst)).toContain("insert");
      }
    });

    test("another scene's parameter of the library's name does not hide the library", () => {
      expect(labelsAt(`scene a(table)\n  Hello.\nend\nscene b\n  Hello {${use}}\nend\n`)).toContain("insert");
    });
  });

  test("a local that has gone out of scope does not hide the library", () => {
    const source = "function other()\n  local table = { mine = 1 }\nend\nfunction main()\n  return table.@1\nend\n";
    expect(labelsAt(source)).toContain("insert");
  });

  test("a function the script adds to a library is offered once, beside the library's", () => {
    const labels = labelsAt(`function table.shuffle(t)\nend\nfunction table.insert(t)\nend\n${inMain("table.@1")}`);
    expect(labels).toEqual(expect.arrayContaining(["shuffle", "remove"]));
    expect(count(labels, "insert")).toBe(1);
  });
});

describe("a value of a style, animation or morph (I-573)", () => {
  const config = {
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
  } as NonNullable<Parameters<typeof labelsAt>[1]>["config"];
  const program = compileProject("store accent = 1\n");
  const offered = (source: string) => labelsAt(source, { config, program });

  test.each([
    ["an animation", (value: string) => `override animation.spin {\n  timing {\n    duration = ${value}\n  }\n}\n`],
    ["a morph", (value: string) => `define morph.blink {\n  duration = ${value}\n}\n`],
    ["a style", (value: string) => `override style.card {\n  width = ${value}\n}\n`],
  ])("offers no library function in %s, and each constant at most once", (_name, define) => {
    for (const value of ["@1", "ma@1", "math.@1", "math.p@1", "1 + math.@1", "string.@1", "f(ma@1)"]) {
      const labels = offered(define(value));
      for (const name of ["floor", "sub", "print", "table"]) expect(labels, value).not.toContain(name);
      expect(count(labels, "pi"), value).toBeLessThanOrEqual(1);
    }
  });

  test("still offers the number constants after math", () => {
    expect(offered("override animation.spin {\n  timing {\n    duration = math.@1\n  }\n}\n")).toContain("pi");
  });
});
