import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///project/main.sd";

const MESSAGE =
  "A variable must be initialized to a number, string, boolean, constant, or divert target.";

function initializerDiagnostics(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? []).filter(
    (diagnostic: any) =>
      (typeof diagnostic.message === "string"
        ? diagnostic.message
        : diagnostic.message?.value) === MESSAGE,
  );
}

describe("store initialized from another variable", () => {
  test("reports on the variable reference of a single-target store", () => {
    const found = initializerDiagnostics("store x = 5\nstore a = x\n");
    expect(found).toHaveLength(1);
    expect(found[0]!.range).toEqual({
      start: { line: 1, character: 10 },
      end: { line: 1, character: 11 },
    });
  });

  const DOUBLE = "function double(x)\n  return x * 2\nend\n";

  test.each([
    ["a store that holds a function", `${DOUBLE}store x = double\nstore a = x\n`],
    ["a name nothing declares", "store a = nope\n"],
    ["a scene", "store a = start\nscene start\n  Hi.\nend\n"],
    ["a function a table holds", "store t = {}\nfunction t.run(x)\n  return x\nend\nstore a = t.run\n"],
    ["a nested function, by its path", "function outer()\n  function inner()\n    return 1\n  end\nend\nstore a = outer.inner\n"],
    ["a nested function, by its name beside it", "function outer()\n  function inner()\n    return 1\n  end\n  store a = inner\nend\n"],
    ["a nested function, by its name inside it", "function outer()\n  function inner()\n    store a = inner\n  end\nend\n"],
    ["a local function, by its name inside it", "function outer()\n  local function inner()\n    store a = inner\n  end\nend\n"],
    ["a builtin","store a = tostring\n"],
    ["a store of a function's name", `${DOUBLE}store double = 3\nstore a = double\n`],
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
  ])("does not report a store initialized from %s", (_, source) => {
    expect(initializerDiagnostics(source)).toHaveLength(0);
  });
});
