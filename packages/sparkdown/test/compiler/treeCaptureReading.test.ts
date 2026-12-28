import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import type { SyntaxNode, Tree } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { parseSource, stripAnsi } from "./grammarSnapshot";

const WORD = { match: "[a-z]+", name: "variable.test" };

const parserOf = (repository: Record<string, any>) =>
  new TextmateGrammarParser({
    name: "test",
    patterns: [{ include: "#Root" }],
    repository: { Word: WORD, ...repository },
  });

function dump(
  repository: Record<string, any>,
  source: string,
): string {
  return stripAnsi(printTree(parserOf(repository).parse(source), source));
}

const nodesNamed = (tree: Tree, name: string): SyntaxNode[] => {
  const nodes: SyntaxNode[] = [];
  tree.iterate({
    enter: ({ node }) => {
      if (node.name === name) nodes.push(node);
    },
  });
  return nodes;
};

const childrenOf = (node: SyntaxNode): SyntaxNode[] => {
  const children: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child);
  return children;
};

const rangesOf = (tree: Tree, name: string) => nodesNamed(tree, name).map(({ from, to }) => [from, to]);

const childNames = (tree: Tree, name: string) =>
  nodesNamed(tree, name).map((node) => childrenOf(node).map((child) => child.name));

describe("tree capture reading", () => {
  test("a begin/end rule with only `captures` uses them for begin and end", () => {
    const tree = dump(
      {
        Root: {
          begin: "(<)",
          end: "(>)",
          patterns: [{ include: "#Word" }],
          captures: { 1: { name: "punctuation.angle.test" } },
        },
      },
      "<a>",
    );
    expect(tree).toMatch(/Root_begin_c1 \[0\.\.1\]: "<"/);
    expect(tree).toMatch(/Root_end \[2\.\.3\]\n\s+└─ Root_\w+_c1 \[2\.\.3\]: ">"/);
  });

  test("beginCaptures and endCaptures take precedence over `captures`", () => {
    const tree = dump(
      {
        Root: {
          begin: "(<)",
          end: "(>)",
          patterns: [{ include: "#Word" }],
          beginCaptures: { 1: { name: "punctuation.open.test" } },
          captures: { 1: { name: "punctuation.angle.test" } },
        },
      },
      "<a>",
    );
    expect(tree).toMatch(/Root_begin_c1 \[0\.\.1\]: "<"/);
    expect(tree).toMatch(/Root_end \[2\.\.3\]\n\s+└─ Root_\w+_c1 \[2\.\.3\]: ">"/);
  });

  test("a capture scans on past a character its patterns cannot read", () => {
    const tree = dump(
      {
        Root: {
          match: "([$]?[a-z]+)",
          captures: { 1: { patterns: [{ include: "#Word" }] } },
        },
      },
      "$c",
    );
    expect(tree).toMatch(/Word \[1\.\.2\]: "c"/);
  });

  test.each([
    ["with text", "([ ]*)", "a  b", [1, 3], ["Blank"]],
    ["without text", "([ ]*)", "ab", [1, 1], ["Blank"]],
    ["that took no part in the match", "([ ]+)?", "ab", [1, 1], []],
  ])("a capture marked `emit` %s has one wrapper node", (_, group, source, range, children) => {
    const tree = parserOf({
      Blank: { match: "[ ]*" },
      Root: {
        match: `(a)${group}(b)`,
        captures: { 2: { emit: true, patterns: [{ include: "#Blank" }] } },
      },
    }).parse(source);
    expect(rangesOf(tree, "Root_c2")).toEqual([range]);
    expect(childNames(tree, "Root_c2")).toEqual([children]);
  });

  test("a capture marked `emit` has one wrapper node around every piece its patterns read", () => {
    const tree = parserOf({
      Quoted: { begin: "'", end: "'", patterns: [{ include: "#Word" }] },
      Blank: { match: "[ ]+" },
      Root: {
        match: "<(.*)>",
        captures: {
          1: { emit: true, patterns: [{ include: "#Quoted" }, { include: "#Word" }, { include: "#Blank" }] },
        },
      },
    }).parse("<a 'b' c>");
    expect(rangesOf(tree, "Root_c1")).toEqual([[1, 8]]);
    expect(childNames(tree, "Root_c1")).toEqual([["Word", "Blank", "Quoted", "Blank", "Word"]]);
  });

  test("a rule marked `emit` that a capture includes keeps its own node", () => {
    const tree = parserOf({
      Part: { emit: true, patterns: [{ include: "#Word" }] },
      Root: {
        match: "<(.*)>",
        captures: { 1: { emit: true, patterns: [{ include: "#Part" }] } },
      },
    }).parse("<a>");
    expect(childNames(tree, "Root_c1")).toEqual([["Part"]]);
    expect(childNames(tree, "Part")).toEqual([["Word"]]);
  });

  test("no capture's node in a Sparkdown script is the child of a node of the same name", () => {
    const tree = parseSource(
      ["function count(n: number)", "  local x = 1, 2", "  return plural(n) | one => x + 1 | other => -x end", "end", ""].join("\n"),
    );
    const captures: SyntaxNode[] = [];
    tree.iterate({
      enter: ({ name, node }) => {
        if (/_c[0-9]+$/.test(name)) captures.push(node);
      },
    });
    const doubled = captures.filter((node) => node.parent?.name === node.name).map((node) => `${node.name} at ${node.from}`);
    expect(captures.length).toBeGreaterThan(20);
    expect(doubled).toEqual([]);
  });
});
