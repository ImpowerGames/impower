import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { getParser } from "../compiler/grammarSnapshot";
import { bigThenBlock, FOR_LOOP, IF_BLOCK, NESTED } from "./editCases";
import { applyEdit, type Edit } from "./incremental";

interface Parsed {
  text: string;
  tree: Tree;
  fragments: readonly TreeFragment[];
}

const LONG_FUNCTION = `function f()\n${Array.from({ length: 1200 }, (_, i) => `  local v${i} = ${i}\n`).join("")}end\n`;

const SOURCES: Record<string, string> = {
  "an if block": IF_BLOCK,
  "a for loop": FOR_LOOP,
  "nested blocks": NESTED,
  "a clause": bigThenBlock(8),
  "blocks in a row": `${FOR_LOOP}${NESTED}${IF_BLOCK}`,
  "a function without its end": FOR_LOOP.trimEnd().slice(0, -"end".length),
  "a function with a long string": "function f()\n  local s = [[\n  one\n\n  two\n  ]]\n\n  return s\nend\n",
};

const lineEndAfter = (text: string, pos: number) => {
  const at = text.indexOf("\n", pos);
  return at < 0 ? text.length : at + 1;
};

function parseTo(text: string, fragments: readonly TreeFragment[], stopAt: number): Parsed {
  const parse = getParser().startParse(text, fragments);
  if (stopAt < text.length) {
    parse.stopAt(stopAt);
  }
  let tree: Tree | null = null;
  while (!tree) {
    tree = parse.advance();
  }
  return { text, tree, fragments: TreeFragment.addTree(tree, fragments, stopAt < text.length) };
}

function edit(parsed: Parsed, change: Edit, stopAt?: number): Parsed {
  const text = applyEdit(parsed.text, change);
  const fragments = TreeFragment.applyChanges(
    parsed.fragments,
    [{ fromA: change.from, toA: change.to, fromB: change.from, toB: change.from + change.insert.length }],
    1,
  );
  return parseTo(text, fragments, stopAt ?? text.length);
}

const finish = (parsed: Parsed) => parseTo(parsed.text, parsed.fragments, parsed.text.length);

function outlineUpTo(tree: Tree, end: number): string {
  const lines: string[] = [];
  let depth = 0;
  tree.iterate({
    enter: (node) => {
      if (node.from >= end || node.name === "ERROR_INCOMPLETE") {
        return false;
      }
      lines.push(`${" ".repeat(depth++)}${node.name} ${node.from} ${Math.min(node.to, end)}`);
      return true;
    },
    leave: () => {
      depth--;
    },
  });
  return lines.join("\n");
}

const compilerOf = (tree: Tree) => tree.prop(cachedCompilerProp) as any;

const expectCold = ({ tree, text }: Parsed) => {
  expect(printTree(tree, text)).toBe(printTree(getParser().parse(text), text));
};

function randomNumbers(seed: number) {
  let state = seed;
  return (bound: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * bound);
  };
}

const INSERTS = [" ", "x", "\n", "end\n", "if a then\n", "  local y = 1\n", "function g()\n", "- ", "]]", '"'];

describe("a parse stopped inside an open block (I-2051)", () => {
  test.each(Object.keys(SOURCES))("%s: stops by the end of the next line, with the nodes a cold parse has so far, and resumes to its tree", (name) => {
    const text = SOURCES[name]!;
    const cold = getParser().parse(text);
    for (let stop = 1; stop < text.length; stop++) {
      const stopped = parseTo(text, [], stop);
      const end = stopped.tree.length;
      expect(end).toBeLessThanOrEqual(lineEndAfter(text, stop));
      expect(outlineUpTo(stopped.tree, end)).toBe(outlineUpTo(cold, end));
      expectCold(finish(stopped));
    }
  });

  test.each(Object.keys(SOURCES))("%s: resumes to the tree of a cold parse from stops all through it", (name) => {
    const text = SOURCES[name]!;
    let parsed = parseTo(text, [], 1);
    for (let stop = 2; stop < text.length; stop += 3) {
      if (stop > parsed.tree.length) {
        parsed = parseTo(text, parsed.fragments, stop);
      }
    }
    expectCold(finish(parsed));
  });

  test.each(Object.keys(SOURCES))("%s: cut off where the parse stopped, it reads as a cold parse of what is left", (name) => {
    const text = SOURCES[name]!;
    for (let stop = 1; stop < text.length; stop++) {
      const stopped = parseTo(text, [], stop);
      const to = stopped.tree.length;
      if (to < text.length) {
        expectCold(edit(stopped, { from: to, to: text.length, insert: "" }));
      }
    }
  });

  test.each(Object.keys(SOURCES))("%s: random edits between stopped parses finish as the tree of a cold parse", (name) => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = randomNumbers(seed);
      let parsed = parseTo(SOURCES[name]!, [], 1 + random(SOURCES[name]!.length));
      for (let step = 0; step < 6; step++) {
        const from = random(parsed.text.length + 1);
        const to = Math.min(parsed.text.length, from + (random(3) === 0 ? random(30) : 0));
        const insert = random(5) === 0 ? "" : INSERTS[random(INSERTS.length)]!;
        const length = parsed.text.length + insert.length - (to - from);
        parsed = edit(parsed, { from, to, insert }, 1 + random(length + 10));
        if (random(3) === 0) {
          parsed = finish(parsed);
          expectCold(parsed);
        }
      }
      expectCold(finish(parsed));
    }
  });

  test("a stopped parse is read on from a line or two before its end", () => {
    const stopped = parseTo(LONG_FUNCTION, [], LONG_FUNCTION.length / 2);
    const end = stopped.tree.length;
    const finished = finish(stopped);
    expect(compilerOf(finished.tree)).toBe(compilerOf(stopped.tree));
    expect(compilerOf(finished.tree).reparsedFrom).toBeGreaterThan(end - 60);
    expectCold(finished);
  });

  test("a key typed in a stopped block hands the tree the block as one buffer built from the buffers around the key", () => {
    const stop = LONG_FUNCTION.length / 2;
    let parsed = parseTo(LONG_FUNCTION, [], stop);
    const from = LONG_FUNCTION.indexOf("local v100 ");
    const buffersOf = (tree: Tree): unknown[] =>
      tree.children.flatMap((child) => ("buffer" in child ? [child] : buffersOf(child)));
    for (let i = 0; i < 3; i++) {
      const before = new Set(buffersOf(parsed.tree));
      parsed = edit(parsed, { from, to: from, insert: " " }, stop + i + 1);
      const after = buffersOf(parsed.tree);
      expect(compilerOf(parsed.tree).nodeCount).toBe(1);
      expect(after.length).toBeGreaterThan(10);
      expect(after.filter((buffer) => !before.has(buffer)).length).toBeLessThan(5);
    }
    expectCold(finish(parsed));
  });

  test("an edit in the part already read reuses the lines after it up to the stop", () => {
    const stop = LONG_FUNCTION.length / 2;
    const stopped = parseTo(LONG_FUNCTION, [], stop);
    const from = LONG_FUNCTION.indexOf("local v20 ");
    const edited = edit(stopped, { from, to: from, insert: " " }, stop + 1);
    const { reparsedFrom, reparsedTo } = compilerOf(edited.tree);
    expect(edited.tree.length).toBe(stopped.tree.length + 1);
    expect(reparsedTo - reparsedFrom).toBeLessThan(100);
    expectCold(finish(edited));
  });

  test("a block read in two parts is handed to the tree as one reused buffer, as after a cold parse", () => {
    const finished = finish(parseTo(LONG_FUNCTION, [], LONG_FUNCTION.length / 2));
    const cold = parseTo(LONG_FUNCTION, [], LONG_FUNCTION.length);
    expect(compilerOf(finished.tree).nodeCount).toBe(compilerOf(cold.tree).nodeCount);
    expect(compilerOf(finished.tree).nodeCount).toBeLessThan(10);
  });
});
