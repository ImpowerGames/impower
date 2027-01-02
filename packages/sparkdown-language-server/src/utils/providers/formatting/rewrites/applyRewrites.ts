import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type FormattingOptions } from "vscode-languageserver";
import { isElseBlock } from "../elseIfInside";
import { type FormattingEdits, type Span } from "../formattingEdits";
import { compactEmptyBlocks, isCompactableBlock } from "./compactEmptyBlocks";
import { compactEmptyBraces, isBraceBody } from "./compactEmptyBraces";
import { foldElseIf } from "./foldElseIf";
import { type FragmentFormatter, isHeaderOpener, type JoinedHeader, joinHeaders } from "./joinHeaders";
import { isSingleQuotedString, normalizeQuotes } from "./normalizeQuotes";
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

export function applyRewrites(
  document: SparkdownDocument,
  tree: Tree,
  walk: Partial<Span>,
  edits: FormattingEdits,
  options: FormattingOptions,
  formatFragment: FragmentFormatter,
): JoinedHeader[] {
  const nodes = collectNodes(tree, walk);
  const rewriting = { document, tree, edits };
  foldElseIf({ ...rewriting, nodes: nodes.elseBlocks });
  compactEmptyBlocks({ ...rewriting, nodes: nodes.compactableBlocks });
  compactEmptyBraces({ ...rewriting, nodes: nodes.braceBodies });
  const joinedHeaders = joinHeaders({ ...rewriting, nodes: nodes.headerOpeners }, options, formatFragment);
  normalizeQuotes({ ...rewriting, nodes: nodes.singleQuotedStrings });
  rewriteTables({ ...rewriting, nodes: nodes.tables }, joinedHeaders);
  return joinedHeaders;
}
