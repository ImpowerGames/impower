import type { Tree } from "@lezer/common";
import { describe, expect, it } from "vitest";
import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { cutIslands } from "../../src/compiler/syntax/storyBlocks";
import { quiet, surface, update } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler } from "./programHarness";

const UNCLOSED = `scene FN_2
add = function(x) total = total + x e...nd
  local a, b = pair(2)
  , 2Pair {a} { = function(n) returnend
end
function describe(n)
end
`;
const CLOSED = UNCLOSED.replace("function describe(n)", "functioreturn n describe(n)");
const MISSING_VALUE = "Expected identifier when parsing expression, got '2'";

const parsed = (compiler: SparkdownCompiler): Tree =>
  (compiler as unknown as { documents: { tree(uri: string): Tree } }).documents.tree(MAIN_URI);

const treeOf = (compiler: SparkdownCompiler): string[] => {
  const nodes: string[] = [];
  parsed(compiler).iterate({
    enter: (node) => {
      nodes.push(`${node.name}:${node.from}-${node.to}`);
    },
  });
  return nodes;
};

const compiled = (c: ReturnType<typeof programCompiler>) => {
  const { program } = c.compile();
  return { ...surface(program), tree: treeOf(c.compiler) };
};

const coldOf = (text: string) => quiet(() => compiled(programCompiler({ [MAIN_URI]: text })));

const edited = (before: string, find: string, replace: string) =>
  quiet(() => {
    const c = programCompiler({ [MAIN_URI]: before });
    c.compile();
    const offset = before.lastIndexOf(find);
    expect(offset).toBeGreaterThanOrEqual(0);
    const after = update(c.compiler, before, 2, offset, offset + find.length, replace);
    return { incremental: compiled(c), after, stats: c.compiler.memoStats(MAIN_URI)!, cut: cutIslands(parsed(c.compiler), after).length };
  });

const reportsMissingValue = (s: { diagnostics: string[] }) =>
  s.diagnostics.some((diagnostic) => diagnostic.includes(MISSING_VALUE));

describe("an edit below a statement of a function whose bracket is not closed", () => {
  it("reports the statement's error once the edit closes the bracket", () => {
    const { incremental, after } = edited(UNCLOSED, "n describe(n)", "return n describe(n)");
    expect(after).toBe(CLOSED);
    const cold = coldOf(after);
    expect(reportsMissingValue(cold)).toBe(true);
    expect(incremental).toEqual(cold);
  });

  it("drops the statement's error once the edit opens the bracket", () => {
    const { incremental, after } = edited(CLOSED, "return n describe(n)", "n describe(n)");
    expect(after).toBe(UNCLOSED);
    const cold = coldOf(after);
    expect(reportsMissingValue(cold)).toBe(false);
    expect(incremental).toEqual(cold);
  });
});

describe("an edit below the statements of a function that leaves its brackets as they were", () => {
  const lines = Array.from({ length: 20 }, (_, i) => `  local v${i} = ${i}`);
  const functionEnding = (last: string) =>
    `scene MAIN\nadd = function(x)\n${lines.join("\n")}\n  ${last}\n`;

  it.each([
    ["closed", "return x\nend\nend", "return x + 1\nend\nend", 0],
    ["not closed", "local t = { x", "local t = { x + 1", 1],
  ])("serves the statements it did not touch when the last bracket is %s", (_state, find, replace, islands) => {
    const { incremental, after, stats, cut } = edited(functionEnding(find), find, replace);
    expect(incremental).toEqual(coldOf(after));
    expect(cut).toBe(islands);
    expect(stats.served).toBeGreaterThanOrEqual(lines.length - 1);
  });
});
