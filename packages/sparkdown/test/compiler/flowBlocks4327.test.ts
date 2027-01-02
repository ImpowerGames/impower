import type { SyntaxNode } from "@lezer/common";
import { describe, expect, test } from "vitest";
import {
  endKeywordOf,
  flowBlockHeader,
  flowBlockHolding,
  flowBlockStatements,
  isFlowBlockPart,
  isStatement,
  isTopLevelNode,
  nodeAfter,
  nodeBefore,
  nodesBeside,
  parentInStatement,
  statementHolding,
  statementsFrom,
  statementStartingAt,
  topLevelNodes,
} from "../../src/compiler/syntax/cstTraversal";
import { optionBodyEnd } from "../../src/compiler/syntax/alternators";
import { parseSource } from "./grammarSnapshot";

const read = (text: string) => {
  const tree = parseSource(text);
  const said = (node: SyntaxNode | null) => (node ? text.slice(node.from, node.to).trim() : null);
  const at = (word: string) => tree.resolveInner(text.indexOf(word), 1);
  const block = (word: string) => flowBlockHolding(at(word));
  return { tree, said, at, block, headerOf: (word: string) => said(block(word) && flowBlockHeader(block(word)!)) };
};

const NESTED = `Before.
scene kitchen(
  guest
)
  Morning light.
  branch tea
    The kettle sings.
  end
  if ready then
    Steam rises.
  end
end
After.
`;

describe("the scene or branch around a node", () => {
  test("is the innermost block that holds it, its header and its `end` included", () => {
    const { tree, said, headerOf, block } = read(NESTED);
    expect(headerOf("Morning")).toBe("scene kitchen(\n  guest\n)");
    expect(headerOf("guest")).toBe("scene kitchen(\n  guest\n)");
    expect(headerOf("kettle")).toBe("branch tea");
    expect(headerOf("tea")).toBe("branch tea");
    expect(headerOf("Steam")).toBe("scene kitchen(\n  guest\n)");
    expect(block("Before")).toBeNull();
    expect(block("After")).toBeNull();
    const ends = topLevelNodes(tree).filter(({ name }) => name === "LuauEndKeyword");
    expect(ends.map((end) => said(flowBlockHeader(flowBlockHolding(end)!)))).toEqual(["branch tea", "scene kitchen(\n  guest\n)"]);
  });

  test("holds the statements between its header and its `end`, a branch's among a scene's", () => {
    const { said, block } = read(NESTED);
    const statements = (word: string) => flowBlockStatements(block(word)!).map(said).filter(Boolean);
    expect(statements("Morning")).toEqual(["Morning light.", "branch tea", "The kettle sings.", "end", "if ready then\n    Steam rises.\n  end"]);
    expect(statements("kettle")).toEqual(["The kettle sings."]);
  });

  test("has its `end` keyword, or none where the next header or the end of the file cut it short", () => {
    const { said, block } = read("scene a\n  Hi.\n  branch b\n    There.\nscene c\n  Ho.\nend\nbranch d\n  Bye.");
    expect(["Hi", "There", "Ho", "Bye"].map((word) => said(endKeywordOf(block(word)!)))).toEqual([null, null, "end", null]);
    expect(["Hi", "There", "Ho", "Bye"].map((word) => said(flowBlockHeader(block(word)!)))).toEqual(["scene a", "branch b", "scene c", "branch d"]);
  });
});

describe("the nodes of the block itself", () => {
  test("stand in no statement, as the root of the tree does", () => {
    const { tree } = read(NESTED);
    let parts = 0;
    tree.iterate({
      enter: ({ node }) => {
        if (!isFlowBlockPart(node)) return;
        parts += 1;
        expect(isStatement(node), node.name).toBe(false);
        expect(isTopLevelNode(node), node.name).toBe(true);
        expect(statementHolding(node), node.name).toBeNull();
        expect(parentInStatement(node), node.name).toBeNull();
        expect([nodeBefore(node), nodeAfter(node)], node.name).toEqual([null, null]);
        expect(nodesBeside(node), node.name).toEqual([node]);
      },
    });
    expect(parts).toBe(14);
  });

  test("are stepped over by a walk that starts anywhere in the script", () => {
    const { tree } = read(NESTED);
    const listed = topLevelNodes(tree).map(({ name, from, to }) => `${name} ${from} ${to}`);
    for (let at = 0; at <= tree.length; at++) {
      const walked = [...statementsFrom(tree, at)].map(({ name, from, to }) => `${name} ${from} ${to}`);
      expect(walked, `from ${at}`).toEqual(topLevelNodes(tree).flatMap(({ to }, i) => (to >= at ? [listed[i]] : [])));
    }
    for (const { name, from, to } of topLevelNodes(tree)) {
      if (from < to) expect(statementStartingAt(tree, from, name)?.to, name).toBe(to);
    }
    expect(statementStartingAt(tree, NESTED.indexOf("scene"), "SceneBlock")).toBeNull();
  });
});

describe("the body of an option that stands in no menu", () => {
  test.each([
    ["the `end` of its scene", "scene start\n  + [First]\n  Took it.\nend\nHello.\n", "end\nHello."],
    ["the `end` of its branch", "scene start\n  branch side\n    + [First]\n    Took it.\n  end\n  Later.\nend\n", "end\n  Later."],
    ["the next scene, where its own has no `end`", "scene start\n  + [First]\n  Took it.\nscene next\n  Hello.\nend\n", "scene next"],
  ])("goes no further than %s", (_what, text, next) => {
    const option = topLevelNodes(parseSource(text)).find(({ name }) => name === "Choice")!;
    const body = text.slice(option.to, optionBodyEnd(option));
    expect(body.trim()).toBe("Took it.");
    expect(text.slice(option.to + body.length).trimStart().startsWith(next)).toBe(true);
  });
});
