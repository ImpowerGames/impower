import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///project/main.sd";

const uriOf = (name: string) => `file:///project/${name}.sd`;

function diagnosticsOf(files: Record<string, string>) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: Object.entries(files).map(([name, text]) => ({
      uri: uriOf(name),
      type: "script",
      name,
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return program.diagnostics ?? {};
}

const initializerDiagnostics = (source: string) =>
  (diagnosticsOf({ main: source })[URI] ?? []).filter(({ code }) => String(code).startsWith("starting-value-"));

const errorsOf = (files: Record<string, string>): string[] =>
  Object.entries(diagnosticsOf(files)).flatMap(([uri, list]) =>
    (list as any[])
      .filter(({ severity }) => severity === 1)
      .map((diagnostic) => {
        const { start, end } = diagnostic.range;
        return `${uri.split("/").at(-1)} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText(diagnostic)}`;
      }),
  );

describe("store initialized from another variable", () => {
  const early = (name: string, store: string) => coded("starting-value-set-later", { name, store });
  const built = (name: string, store: string) => coded("starting-value-built-later", { name, store });

  test.each<[string, Record<string, string>, string]>([
    ["a store below", { main: "store b = a\nstore a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a store below, in parentheses", { main: "store b = (a)\nstore a = 1\n" }, `main.sd 0:11-0:12 ${early("a", "b")}`],
    ["a store below, by the globals table", { main: "store b = _G.a\nstore a = 1\n" }, `main.sd 0:10-0:14 ${early("a", "b")}`],
    ["a field of a store below", { main: "store b = a.x\nstore a = { x = 1 }\n" }, `main.sd 0:10-0:13 ${early("a", "b")}`],
    ["another name of its own line", { main: "store a, b = 1, a\n" }, `main.sd 0:16-0:17 ${early("a", "b")}`],
    ["a store of a script read later", { main: "store b = a\n", other: "store a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a define that reads it", { main: "store b = note\ndefine note {\n  page = b\n}\n" }, `main.sd 0:10-0:14 ${built("note", "b")}`],
    [
      "a definition of a kind that reads it",
      { main: "store b = note.first\ndefine note {\n  page = 1\n}\ndefine note.first {\n  page = b\n}\n" },
      `main.sd 0:10-0:20 ${built("note.first", "b")}`,
    ],
    [
      "a field that an override fills from it",
      { main: "store b = note.page\ndefine note {\n  page = 1\n}\noverride note {\n  page = b\n}\n" },
      `main.sd 0:10-0:19 ${built("note", "b")}`,
    ],
    ["itself", { main: "store b = b\n" }, `main.sd 0:10-0:11 ${coded("starting-value-of-itself", { name: "b" })}`],
  ])("reports on a store initialized from %s, which takes its value later", (_, files, error) => {
    expect(errorsOf({ ...files, main: `${files["main"]}\nscene start\n  Hi.\nend\n` })).toEqual([error]);
  });

  const DOUBLE = "function double(x)\n  return x * 2\nend\n";
  const NOTES = "define note {\n  page = 1\n}\ndefine note.first {\n  page = 1\n}\ndefine note.second {\n  page = 1\n}\n";

  test.each([
    ["a name nothing declares", "store a = nope\n", "not-found", "nope"],
    ["a scene", "store a = start\nscene start\n  Hi.\nend\n", "place", "start"],
    ["a function a table holds", "store t = {}\nfunction t.run(x)\n  return x\nend\nstore a = t.run\n", "running", "t.run"],
    ["a nested function, by its path", "function outer()\n  function inner()\n    return 1\n  end\nend\nstore a = outer.inner\n", "not-found", "outer.inner"],
    ["a nested function, by its name beside it", "function outer()\n  function inner()\n    return 1\n  end\n  store a = inner\nend\n", "running", "inner"],
    ["a nested function, by its name inside it", "function outer()\n  function inner()\n    store a = inner\n  end\nend\n", "running", "inner"],
    ["a local function, by its name inside it", "function outer()\n  local function inner()\n    store a = inner\n  end\nend\n", "running", "inner"],
    ["a builtin","store a = tostring\n", "builtin", "tostring"],
    ["a method a table holds", "store t = {}\nfunction t:run()\n  return 1\nend\nstore a = t.run\n", "running", "t.run"],
    ["a field a define does not hold", "define note {\n  page = 1\n}\nstore a = note.line\n", "not-found", "note.line"],
    ["a definition a kind does not hold", "define note {\n  page = 1\n}\nstore a = note.last\n", "not-found", "note.last"],
    ["a builtin kind", "store a = color\n", "builtin", "color"],
    ["the globals table", "store a = _G\n", "builtin", "_G"],
    ["a name only a scene assigns", "store a = late\nscene start\n  & late = 1\nend\n", "running", "late"],
    ["a branch", "scene start\n  branch leaf\n    Hi.\n  end\nend\nstore a = start.leaf\n", "place", "start.leaf"],
    ["a library", "store a = math\n", "builtin", "math"],
    ["a function of a library", "store a = math.floor\n", "builtin", "math.floor"],
    ["an image no script defines", "store a = image.hero\n", "not-defined", "image.hero"],
    ["a field that an override gives another definition", `${NOTES}override note.first {\n  declare line = 2\n}\nstore a = note.second.line\n`, "not-found", "note.second.line"],
    ["a name nothing declares, by the globals table, beside a parameter of the name", "function g(nope)\n  store a = _G.nope\nend\n", "not-found", "_G.nope"],
    ["a name nothing declares, by the globals table, beside a local of the name", "function g()\n  local nope = 1\n  store a = _G.nope\nend\n", "not-found", "_G.nope"],
    ["a builtin kind, by the globals table, beside a parameter of the name", "function g(color)\n  store a = _G.color\nend\n", "builtin", "_G.color"],
    ["a style", "define style.box {\n  width = 3\n}\nstore a = style.box\n", "style", "style.box"],
    ["a field of a style that reads a store", "store w = 4\ndefine style.box {\n  width = w\n}\nstore a = style.box.width\n", "style", "style.box.width"],
    ["a parameter of a function's name", `${DOUBLE}function g(double)\n  store a = double\nend\n`, "running", "double"],
  ])("reports on a store initialized from %s", (_, source, problem, name) => {
    const found = initializerDiagnostics(source);
    expect(found).toMatchObject([{ severity: 1, code: `starting-value-${problem}`, data: { values: { name, store: "a" } } }]);
    const { line, character } = found[0]!.range.start;
    expect(source.split("\n")[line]!.slice(0, character).trim()).toBe("store a =");
  });

  test.each([
    ["a function", `${DOUBLE}store a = double\n`],
    ["a function declared below", `store a = double\n${DOUBLE}`],
    ["a number", "store a = 2\n"],
    ["a string", 'store a = "text"\n'],
    ["a boolean", "store a = true\n"],
    ["a constant", "const c = 1\nstore a = c\n"],
    ["a field of a constant", "store a = c.x\nconst c = { x = 1 }\n"],
    ["a store that holds a function", `${DOUBLE}store x = double\nstore a = x\n`],
    ["a store, by the globals table, beside a parameter of the name", "store x = 1\nfunction g(x)\n  store a = _G.x\nend\n"],
    ["a store of a function's name", `${DOUBLE}store double = 3\nstore a = double\n`],
  ])("does not report a store initialized from %s", (_, source) => {
    expect(initializerDiagnostics(source)).toHaveLength(0);
  });
});

describe("a store misplaced in a scene, initialized from a name the scene declares too (I-4026)", () => {
  const startingValueErrors = (...body: string[]) =>
    errorsOf({ main: ["store a = 5", "store t = { x = 5 }", "scene start", ...body, "end", ""].join("\n") }).filter((line) => /starting-value-/.test(line));

  test.each([
    ["a local below it", ["  store b = a", "  local a = 7", "  Got {b} {a}."]],
    ["a local below it, by its field", ["  store b = t.x", "  local t = { x = 7 }", "  Got {b} {t.x}."]],
    ["a local of an arm in braces above it", ["  Shown {cycle | local a = 1 a | 2 end}.", "  store b = a", "  Got {b}."]],
  ])("has no error about its value, past %s", (_name, body) => {
    expect(startingValueErrors(...body)).toEqual([]);
  });

  test("is told that a local above it has no value yet", () => {
    expect(startingValueErrors("  local a = 7", "  store b = a", "  Got {b} {a}.")).toEqual([
      `main.sd 4:12-4:13 ${coded("starting-value-running", { name: "a", store: "b" })}`,
    ]);
  });
});
