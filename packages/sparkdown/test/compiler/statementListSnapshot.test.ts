import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import {
  nodeAfter,
  nodeBefore,
  nodePast,
  nodesBeside,
  statementHolding,
  statementPlace,
  topLevelNodes,
} from "../../src/compiler/syntax/cstTraversal";
import { parseSource } from "./grammarSnapshot";

const SNAPSHOTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "__snapshots__");
const GRAMMAR_DIR = join(SNAPSHOTS_DIR, "grammar");

const categories = readdirSync(GRAMMAR_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => ({
    category: name,
    scripts: readdirSync(join(GRAMMAR_DIR, name))
      .filter((file) => file.endsWith(".sd"))
      .sort()
      .map((file) => ({ file, text: readFileSync(join(GRAMMAR_DIR, name, file), "utf8") })),
  }));

const span = (node: SyntaxNode | null) => (node ? `${node.name} ${node.from}-${node.to}` : null);

const holdersOf = (statement: SyntaxNode): Set<string | null> => {
  const holders = new Set<string | null>();
  const cursor = statement.cursor();
  do {
    holders.add(span(statementHolding(cursor.node)));
  } while (cursor.next() && cursor.from < statement.to);
  return holders;
};

test("every source of the grammar corpus stands in a category", () => {
  const all = readdirSync(GRAMMAR_DIR, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".sd"));
  expect(all.length).toBeGreaterThan(0);
  expect(categories.flatMap(({ scripts }) => scripts)).toHaveLength(all.length);
});

describe("the statement list of every grammar corpus script", () => {
  for (const { category, scripts } of categories) {
    describe(category, () => {
      for (const { file, text } of scripts) {
        const name = file.slice(0, -".sd".length);
        test(name, async () => {
          const listed = topLevelNodes(parseSource(text)).map((node) => `${span(node)}\n`);
          await expect(listed.join("")).toMatchFileSnapshot(join(SNAPSHOTS_DIR, "statements", category, `${name}.snap`));
        });
      }
    });
  }
});

describe("a statement knows its place, its neighbours and what it holds", () => {
  for (const { category, scripts } of categories) {
    test(category, () => {
      for (const { file, text } of scripts) {
        const nodes = topLevelNodes(parseSource(text));
        nodes.forEach((node, at) => {
          const place = statementPlace(node);
          expect(place.nodes === nodes && place.index, file).toBe(at);
          expect(nodesBeside(node) === nodes, file).toBe(true);
          const next = span(nodes[at + 1] ?? null);
          expect(span(nodeAfter(node)), file).toBe(next);
          expect(span(nodePast(node.lastChild ?? node)), file).toBe(next);
          expect(span(nodeBefore(node)), file).toBe(span(nodes[at - 1] ?? null));
          if (node.from < node.to) expect([...holdersOf(node)], file).toEqual([span(node)]);
        });
      }
    });
  }
});

test("a node inside a statement has its siblings for neighbours", () => {
  const [define] = topLevelNodes(parseSource("define hero {\n  a = 1\n  b = 2\n}\n"));
  const first = define!.firstChild!;
  expect(first.nextSibling).not.toBeNull();
  expect(span(nodeAfter(first))).toBe(span(first.nextSibling));
  expect(span(nodeBefore(first.nextSibling!))).toBe(span(first));
  expect(nodeBefore(first)).toBeNull();
});

test("the root of the tree stands in no statement", () => {
  const { topNode } = parseSource("Hello.\n");
  expect(statementHolding(topNode)).toBeNull();
  expect(nodeAfter(topNode)).toBeNull();
  expect(() => statementPlace(topNode)).toThrow("is not a statement of its script");
});
