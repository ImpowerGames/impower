import type { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import { isStatement, TOP_LEVEL_BOUND, topLevelBounds } from "@impower/sparkdown/src/compiler/syntax";

const SCREENPLAY_ELEMENT_NODES: ReadonlySet<string> = new Set([
  "FrontMatter",
  "Scene",
  "Branch",
  "BlockTitle",
  "InlineTitle",
  "BlockHeading",
  "InlineHeading",
  "BlockTransitional",
  "InlineTransitional",
  "BlockWrite",
  "InlineWrite",
  "BlockDialogue",
  "InlineDialogue",
  "BlockAction",
  "InlineAction",
  "ImplicitAction",
  "Choice",
  "Newline",
  "Whitespace",
]);

export const printsAsBlankLine = (node: SyntaxNode): boolean =>
  !SCREENPLAY_ELEMENT_NODES.has(node.name) && isStatement(node);

const topLevelTest = (tree: Tree): ((node: SyntaxNodeRef) => boolean) => {
  const bounds = topLevelBounds(tree);
  const starting = new Map<number, number[]>();
  for (let at = 0; at < bounds.length; at += TOP_LEVEL_BOUND) {
    const from = bounds[at]!;
    const others = starting.get(from);
    if (others) others.push(at);
    else starting.set(from, [at]);
  }
  return (node) =>
    starting.get(node.from)?.some((at) => bounds[at + 1] === node.to && bounds[at + 2] === node.type.id) ?? false;
};

export const blankLineTest = (tree: Tree): ((node: SyntaxNodeRef) => boolean) => {
  const isTopLevel = topLevelTest(tree);
  return (node) => !SCREENPLAY_ELEMENT_NODES.has(node.name) && isTopLevel(node);
};
