import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///project/main.sd";

const MESSAGE =
  "A variable must be initialized to a number, string, boolean, constant, or divert target.";

const uriOf = (name: string) => `file:///project/${name}.sd`;

const messageOf = (diagnostic: any): string =>
  typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message?.value;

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
  (diagnosticsOf({ main: source })[URI] ?? []).filter((diagnostic: any) => messageOf(diagnostic) === MESSAGE);

const errorsOf = (files: Record<string, string>): string[] =>
  Object.entries(diagnosticsOf(files)).flatMap(([uri, list]) =>
    (list as any[])
      .filter(({ severity }) => severity === 1)
      .map((diagnostic) => {
        const { start, end } = diagnostic.range;
        return `${uri.split("/").at(-1)} ${start.line}:${start.character}-${end.line}:${end.character} ${messageOf(diagnostic)}`;
      }),
  );

describe("store initialized from another variable", () => {
  const early = (source: string, store: string) => `\`${source}\` has no value yet here; declare \`${source}\` above \`${store}\``;

  test.each<[string, Record<string, string>, string]>([
    ["a store below", { main: "store b = a\nstore a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a store below, in parentheses", { main: "store b = (a)\nstore a = 1\n" }, `main.sd 0:11-0:12 ${early("a", "b")}`],
    ["a store below, by the globals table", { main: "store b = _G.a\nstore a = 1\n" }, `main.sd 0:10-0:14 ${early("a", "b")}`],
    ["a field of a store below", { main: "store b = a.x\nstore a = { x = 1 }\n" }, `main.sd 0:10-0:13 ${early("a", "b")}`],
    ["another name of its own line", { main: "store a, b = 1, a\n" }, `main.sd 0:16-0:17 ${early("a", "b")}`],
    ["a store of a script read later", { main: "store b = a\n", other: "store a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a define that reads it", { main: "store b = note\ndefine note {\n  page = b\n}\n" }, `main.sd 0:10-0:14 ${early("note", "b")}`],
    [
      "a definition of a kind that reads it",
      { main: "store b = note.first\ndefine note {\n  page = 1\n}\ndefine note.first {\n  page = b\n}\n" },
      `main.sd 0:10-0:20 ${early("note.first", "b")}`,
    ],
    ["itself", { main: "store b = b\n" }, "main.sd 0:10-0:11 `b` cannot start with its own value"],
  ])("reports on a store initialized from %s, which takes its value later", (_, files, error) => {
    expect(errorsOf({ ...files, main: `${files["main"]}\nscene start\n  Hi.\nend\n` })).toEqual([error]);
  });

  const DOUBLE = "function double(x)\n  return x * 2\nend\n";

  test.each([
    ["a name nothing declares", "store a = nope\n"],
    ["a scene", "store a = start\nscene start\n  Hi.\nend\n"],
    ["a function a table holds", "store t = {}\nfunction t.run(x)\n  return x\nend\nstore a = t.run\n"],
    ["a nested function, by its path", "function outer()\n  function inner()\n    return 1\n  end\nend\nstore a = outer.inner\n"],
    ["a nested function, by its name beside it", "function outer()\n  function inner()\n    return 1\n  end\n  store a = inner\nend\n"],
    ["a nested function, by its name inside it", "function outer()\n  function inner()\n    store a = inner\n  end\nend\n"],
    ["a local function, by its name inside it", "function outer()\n  local function inner()\n    store a = inner\n  end\nend\n"],
    ["a builtin","store a = tostring\n"],
    ["a method a table holds", "store t = {}\nfunction t:run()\n  return 1\nend\nstore a = t.run\n"],
    ["a field a define does not hold", "define note {\n  page = 1\n}\nstore a = note.line\n"],
    ["a definition a kind does not hold", "define note {\n  page = 1\n}\nstore a = note.last\n"],
    ["a builtin kind", "store a = color\n"],
    ["the globals table", "store a = _G\n"],
    ["a name only a scene assigns", "store a = late\nscene start\n  & late = 1\nend\n"],
    ["a parameter of a function's name", `${DOUBLE}function g(double)\n  store a = double\nend\n`],
  ])("reports on a store initialized from %s", (_, source) => {
    const found = initializerDiagnostics(source);
    expect(found).toHaveLength(1);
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
    ["a store of a function's name", `${DOUBLE}store double = 3\nstore a = double\n`],
  ])("does not report a store initialized from %s", (_, source) => {
    expect(initializerDiagnostics(source)).toHaveLength(0);
  });
});
