import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SyntaxNode, Tree } from "@lezer/common";
import { isElseBlock } from "../elseIfInside";
import { type Span } from "../formattingEdits";
import { type FormattingScope } from "../formattingScope";
import { type TextChange } from "../textChanges";
import { compactEmptyBlocks, isCompactableBlock } from "./compactEmptyBlocks";
import { compactEmptyBraces, isBraceBody } from "./compactEmptyBraces";
import { foldElseIf } from "./foldElseIf";
import { isHeaderOpener, joinHeaders } from "./joinHeaders";
import { isSingleQuotedString, normalizeQuotes } from "./normalizeQuotes";
import { type Rewrite, RewriteChanges } from "./rewrite";
import { isTable, rewriteTables } from "./rewriteTables";

const WANTED_NODES = {
  elseBlocks: isElseBlock,
  compactableBlocks: isCompactableBlock,
  braceBodies: isBraceBody,
  headerOpeners: isHeaderOpener,
  singleQuotedStrings: isSingleQuotedString,
  tables: isTable,
};

type NodeKind = keyof typeof WANTED_NODES;

const NODE_KINDS = Object.keys(WANTED_NODES) as NodeKind[];

function collectNodes(tree: Tree, walk: Partial<Span>): Record<NodeKind, SyntaxNode[]> {
  const nodes: Record<NodeKind, SyntaxNode[]> = {
    elseBlocks: [],
    compactableBlocks: [],
    braceBodies: [],
    headerOpeners: [],
    singleQuotedStrings: [],
    tables: [],
  };
  const kindsByName = new Map<string, NodeKind[]>();
  tree.iterate({
    ...walk,
    enter: (entered) => {
      let kinds = kindsByName.get(entered.name);
      if (!kinds) {
        kinds = NODE_KINDS.filter((kind) => WANTED_NODES[kind](entered.name));
        kindsByName.set(entered.name, kinds);
      }
      for (const kind of kinds) nodes[kind].push(entered.node);
    },
  });
  return nodes;
}

export function findRewrites(document: SparkdownDocument, tree: Tree, { walk, range }: FormattingScope): TextChange[] {
  const nodes = collectNodes(tree, walk);
  const changes = new RewriteChanges(document, range);
  const joined = joinHeaders({ document, tree, changes, nodes: nodes.headerOpeners });
  const awayFromJoined = (node: SyntaxNode) =>
    !joined.some((header) => node.from < header.to && header.from < node.to);
  const rewriting = (kind: NodeKind): Rewrite => ({
    document,
    tree,
    changes,
    nodes: nodes[kind].filter(awayFromJoined),
  });
  foldElseIf(rewriting("elseBlocks"));
  compactEmptyBlocks(rewriting("compactableBlocks"));
  compactEmptyBraces(rewriting("braceBodies"));
  normalizeQuotes(rewriting("singleQuotedStrings"));
  rewriteTables(rewriting("tables"));
  return changes.inOrder();
}
