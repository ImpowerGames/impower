import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { compileTyped } from "../typecheck/compiledTypes";

const OTHER_URI = "inmemory:///other.sd";
const LUAU_URI = "inmemory:///tools.luau";

const typeWarnings = async (text: string, others: Record<string, string> = {}): Promise<string[]> => {
  const { compiler } = programCompiler({ [MAIN_URI]: text, ...others });
  const { program } = await compileTyped(compiler, MAIN_URI);
  return (program.diagnostics?.[MAIN_URI] ?? [])
    .filter(({ origin }) => origin === "types")
    .map(({ range: { start, end }, message }) =>
      `${start.line}:${start.character}-${end.line}:${end.character} ${typeof message === "string" ? message : message.value}`);
};

const unknown = (line: number, from: number, name: string) =>
  `${line}:${from}-${line}:${from + name.length} Unknown global '${name}'; consider assigning to it first`;

describe.each([
  ["nonstrict", ""],
  ["strict", "---\ntypecheck: strict\n---\n"],
])("a local function's name is no global in %s", (_mode, header) => {
  const top = header.split("\n").length - 1;

  test("its own parameter annotation does not see it", async () => {
    expect(await typeWarnings(`${header}function probe()\n  local function f(a: typeof(f)) end\nend\n`)).toContain(unknown(top + 1, 29, "f"));
  });

  test("its own return annotation does not see it", async () => {
    expect(await typeWarnings(`${header}function probe()\n  local function f(): typeof(f)\n    return nil :: any\n  end\nend\n`)).toContain(unknown(top + 1, 29, "f"));
  });

  test("the annotation of one at the top level does not see it", async () => {
    expect(await typeWarnings(`${header}local function f(a: typeof(f)) end\n`)).toContain(unknown(top, 27, "f"));
  });

  test("another function does not see it", async () => {
    const text = `${header}function a()\n  local function f() end\n  f()\nend\nfunction b()\n  f()\n  local x: typeof(f) = 1\nend\n`;
    expect(await typeWarnings(text)).toEqual([unknown(top + 5, 2, "f"), unknown(top + 6, 18, "f")]);
  });

  test("a constant function inside a function is local to it", async () => {
    const text = `${header}function a()\n  const function f() end\n  f()\nend\nfunction b()\n  f()\nend\n`;
    expect(await typeWarnings(text)).toEqual([unknown(top + 5, 2, "f")]);
  });
});

describe("names that stay known", () => {
  test.each([
    ["a global function in its own annotation", "function f(a: typeof(f)) end\n"],
    ["a global function declared inside a function", "function probe()\n  function f(a: typeof(f)) end\nend\nfunction other()\n  f(nil)\nend\n"],
    ["a global function that shares its name with a local one", "function f() end\nfunction a()\n  local function f() end\n  f()\nend\nfunction b()\n  f()\nend\n"],
    ["a constant function of the file", "const function f() end\nfunction b()\n  f()\nend\n"],
    ["a local function in its own body and below", "function a()\n  local function f(n)\n    if n > 0 then f(n - 1) end\n  end\n  f(2)\nend\n"],
    ["a scene's local function in the scene and its branch", "scene one\n  & local function f() end\n  & f()\n  branch two\n    & f()\n  end\nend\n"],
  ])("%s", async (_name, text) => {
    expect(await typeWarnings(text)).toEqual([]);
  });

  test("a global function another file declares", async () => {
    expect(await typeWarnings("function b()\n  f()\nend\n", { [OTHER_URI]: "function f() end\n" })).toEqual([]);
  });
});

test("another script's local function is unknown", async () => {
  const others = { [OTHER_URI]: "function a()\n  local function f() end\nend\n" };
  expect(await typeWarnings("function b()\n  f()\nend\n", others)).toEqual([unknown(1, 2, "f")]);
});

test("a module the script runs gives it its global functions, not its local or constant ones", async () => {
  const text = 'run "tools.luau"\nfunction b()\n  k()\n  g()\n  h()\nend\n';
  const others = { [LUAU_URI]: "function k() end\nlocal function g() end\nconst function h() end\n" };
  expect(await typeWarnings(text, others)).toEqual([unknown(3, 2, "g"), unknown(4, 2, "h")]);
});
