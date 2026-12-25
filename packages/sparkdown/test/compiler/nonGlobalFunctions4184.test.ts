import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";

const OTHER_URI = "inmemory:///other.sd";
const LUAU_URI = "inmemory:///tools.luau";

const typesOf = (program: SparkProgram): string[] =>
  (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ range: { start }, message }) => `${start.line}: ${typeof message === "string" ? message : message.value}`);

const typeWarnings = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: text, ...others });
  const { program } = await compileTyped(compiler, MAIN_URI);
  return typesOf(program);
};

const unknown = (line: number, name: string) => `${line}: Unknown global '${name}'; consider assigning to it first`;

const lineOf = (text: string, needle: string) => text.slice(0, text.indexOf(needle)).split("\n").length - 1;

const G = 'function g()\n    return "hi"\n  end';
const HERO = `define hero {\n  name = "H"\n  ${G}\n}\n`;
const ASSIGNED = `function outer()\n  local g = nil\n  ${G}\nend\n`;
const IN_SCENE = "scene one\n  & g()\n  & nope()\nend\n";
const IN_FUNCTION = "function b()\n  g()\n  nope()\nend\n";

describe.each([
  ["nonstrict", ""],
  ["strict", "---\ntypecheck: strict\n---\n"],
])("the bare name of a function that declares no global is unknown in %s", (_mode, header) => {
  describe.each([
    ["a definition's function", HERO],
    ["a function assigned to a local", ASSIGNED],
  ])("%s", (_form, declaration) => {
    test.each([
      ["a scene", IN_SCENE],
      ["another function", IN_FUNCTION],
    ])("in %s", async (_place, use) => {
      const text = header + declaration + use;
      const line = lineOf(text, "nope()");
      expect(await typeWarnings(text)).toEqual([unknown(line - 1, "g"), unknown(line, "nope")]);
    });

    test("in another file", async () => {
      const text = header + IN_FUNCTION;
      const line = lineOf(text, "nope()");
      expect(await typeWarnings(text, { [OTHER_URI]: declaration })).toEqual([unknown(line - 1, "g"), unknown(line, "nope")]);
    });
  });
});

const start = (setup: string) => `scene start\n  ${setup}\n  & g()\nend\n`;
const outer = (body: string) => `function outer()\n  ${body}\n  return "o"\nend\n${start("& outer()")}`;
const inScene = (body: string) =>
  `scene start\n  ${body}\n  & local h = function()\n    ${G}\n  end\n  & h()\n  -> two\nend\nscene two\n  & g()\nend\n`;

const NOT_GLOBAL: [string, string][] = [
  ["a member of a definition", `${HERO}${start("& hero.g()")}`],
  ["a member of a definition's block", `define hero {\n  sub {\n    ${G}\n  }\n}\n${start("& hero.sub.g()")}`],
  ["a local declared before it", outer(`local g = nil\n  ${G}`)],
  ["the second name of a local statement", outer(`local a, g = 1, 2\n  ${G}`)],
  ["a constant", outer(`const g = nil\n  ${G}`)],
  ["a local function", outer(`local function g() end\n  ${G}`)],
  ["a parameter", outer(G).replace("outer()", "outer(g)").replace("& outer()", "& outer(1)")],
  ["a loop variable", outer(`for g = 1, 2 do\n  ${G}\n  end`)],
  ["a local of the block around it", outer(`do\n  local g = nil\n  ${G}\n  end`)],
  ["a local two functions up", outer(`local g = nil\n  function mid()\n  ${G}\n  end\n  mid()`)],
  ["a local of a function value", outer(`local h = function()\n  local g = nil\n  ${G}\n  end\n  h()`)],
  ["a local of the scene around its function", inScene("& local g = nil")],
];

const GLOBAL: [string, string][] = [
  ["with no local of its name", outer(G)],
  ["above a local of its name", outer(`${G}\n  local g = nil`)],
  ["after the block that holds the local", outer(`do\n    local g = nil\n  end\n  ${G}`)],
  ["whose own parameter has its name", outer(G.replace("g()", "g(g)"))],
  ["also assigned to a local elsewhere", `${G}\n${outer(`local g = nil\n  ${G}`)}`],
  ["inside a definition's function", `define hero {\n  function go()\n    ${G}\n    return "o"\n  end\n}\n${start("& hero.go()")}`],
  ["in a function of a scene", inScene("& local a = nil")],
];

test.each(NOT_GLOBAL)("a function that is or assigns %s declares no global", async (_name, text) => {
  expect(await typeWarnings(text)).toContain(unknown(lineOf(text, "& g()"), "g"));
});

test.each(GLOBAL)("a function %s declares a global", async (_name, text) => {
  expect(await typeWarnings(text)).toEqual([]);
});

test.each([
  ["a local of the module", `local g = nil\n${G}\n`, [unknown(2, "g")]],
  ["a local of a block of the module", `do\n  local g = nil\n  ${G}\nend\n`, [unknown(2, "g")]],
  ["a local below it", `${G}\nlocal g = nil\n`, []],
])("a module's function with %s", async (_name, module, expected) => {
  const text = 'run "tools.luau"\nfunction b()\n  g()\nend\n';
  expect(await typeWarnings(text, { [LUAU_URI]: module })).toEqual(expected);
});

test("a definition's function stays known as a member, in its file and in another", async () => {
  const use = "---\ntypecheck: strict\n---\nfunction b()\n  hero.g()\n  local greet = hero.g\n  g()\n  return greet\nend\n";
  expect(await typeWarnings(use + HERO)).toEqual([unknown(6, "g")]);
  expect(await typeWarnings(use, { [OTHER_URI]: HERO })).toEqual([unknown(6, "g")]);
});

test("an edit that adds or removes the local above a function changes whether its name is known", async () => {
  const text = outer(G);
  const { compiler } = programCompiler({ [MAIN_URI]: text });
  const checked = async () => typesOf((await compileTyped(compiler, MAIN_URI)).program);
  const edit = (version: number, endLine: number, inserted: string) =>
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version },
      contentChanges: [{ range: { start: { line: 1, character: 0 }, end: { line: endLine, character: 0 } }, text: inserted }],
    });
  expect(await checked()).toEqual([]);
  edit(2, 1, "  local g = nil\n");
  expect(await checked()).toEqual([unknown(lineOf(text, "& g()") + 1, "g")]);
  edit(3, 2, "");
  expect(await checked()).toEqual([]);
});
