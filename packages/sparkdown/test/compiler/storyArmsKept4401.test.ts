import { expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";

const URI = "inmemory:///main.sd";

const compilerOf = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  return compiler;
};

type Compiler = ReturnType<typeof compilerOf>;

const diagnostics = (compiler: Compiler) => compiler.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? [];
const textOf = (compiler: Compiler) => {
  const document = compiler.documents.get(URI)!;
  return document.read(0, document.length);
};
const replace = (compiler: Compiler, find: string, text: string) => {
  const document = compiler.documents.get(URI)!;
  const at = textOf(compiler).indexOf(find);
  expect(at, find).toBeGreaterThanOrEqual(0);
  compiler.updateDocument({ textDocument: { uri: URI, version: document.version + 1 }, contentChanges: [{ range: document.range(at, at + find.length), text }] });
};
const keptBlocks = (compiler: Compiler) => new Set([...compiler.documents.luauCacheFor(URI)!.arms.values()].map(({ arm }) => arm.block));

const SCRIPT = `function f()
  total = 1
  return total
end

scene start
  Top.
  queue
  |
    & local own = 1
    & local function g() end
    & local function g() end
    & g()
    Shown {own}.
  | & hp = 1 print(own)
  end
  match 1
  | 1 =>
    & local a, a = 1, 2
    Shown {a}{f()}.
  end
  match 1
  | 1 =>
    & local a, a = 1, 2
    Shown {a}{f()}.
  end
  & local h = function() local own = 2 return own end
  Last {h()}.
end
`;

test("after each edit, the arms that did not change give the warnings of a cold compile, without being read again", () => {
  const compiler = compilerOf(SCRIPT);
  expect(diagnostics(compiler).length).toBeGreaterThan(4);
  const steps: [find: string, text: string, read: number][] = [
    ["Top.", "Top of it.", 0],
    ["Top of it.", "Top.\n  More.", 0],
    ["  More.\n", "", 0],
    ["function f()", "store hp = 1\n\nfunction f()", 0],
    ["Shown {own}.", "Shown {own}, twice {own}.", 1],
    ["& local a, a = 1, 2", "& local a, b = 1, 2", 1],
    ["& local a, b = 1, 2", "& local a, a = 1, 2", 1],
    ["  | & hp", "    | & hp", 2],
    ["queue\n  |\n", "cycle\n  |\n", 0],
    ["& local own = 1", "& local own = ", 0],
    ["& local own = ", "& local own = 1", 1],
    ["  | 1 =>\n", "  | 1 =>\n    & print(own)\n", 1],
  ];
  for (const [find, text, read] of steps) {
    const before = keptBlocks(compiler);
    replace(compiler, find, text);
    const found = diagnostics(compiler);
    expect(found, text).toEqual(diagnostics(compilerOf(textOf(compiler))));
    expect([...keptBlocks(compiler)].filter((block) => !before.has(block)).length, text).toBe(read);
  }
});
