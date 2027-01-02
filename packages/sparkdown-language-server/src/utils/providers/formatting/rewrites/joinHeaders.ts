import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { blockCommentOpener, isExplicitRuleName } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type Span } from "../formattingEdits";
import { COMMENT_NODE_REGEX, insideNode } from "../nodeReads";
import { type Rewrite } from "./rewrite";

const LITERAL_NODE_REGEX = /(?:String|Comment)$/;

const HEADER_LINE_BUDGET = 100;

const LOOP_CONDITIONS = {
  LuauWhileLoop: "LuauWhileCondition",
  LuauForLoop: "LuauForCondition",
} as const;

interface BrokenHeader extends Span {
  breaks: readonly Span[];
}

function ifHeaderStart(thenKeyword: SyntaxNode): number | undefined {
  for (let node = thenKeyword.parent; node; node = node.parent) {
    if (
      isExplicitRuleName(node.name, "LuauTernaryExpression") ||
      node.name === "LuauSparkdownChooseThenClause" ||
      node.name === "LuauSparkdownIfBlock" ||
      node.name === "LuauSparkdownElseifBlock"
    ) {
      return undefined;
    }
    if (node.name === "LuauIfBlock" || node.name === "LuauElseifBlock") {
      return node.getChild(`${node.name}_begin`)?.to;
    }
  }
  return undefined;
}

function loopHeaderStart(doKeyword: SyntaxNode): number | undefined {
  let block = doKeyword.parent;
  while (block && block.name !== "LuauDoBlock") {
    if (!block.name.startsWith("LuauDoBlock_")) return undefined;
    block = block.parent;
  }
  const content = block?.parent;
  const loop = content?.parent;
  if (!block || !content || !loop || !(loop.name in LOOP_CONDITIONS)) return undefined;
  const condition = LOOP_CONDITIONS[loop.name as keyof typeof LOOP_CONDITIONS];
  if (content.name !== `${loop.name}_content` || block.prevSibling?.name !== condition) return undefined;
  return loop.getChild(`${loop.name}_begin`)?.to;
}

export const isHeaderOpener = (name: string): boolean => name === "LuauThenKeyword" || name === "LuauDoKeyword";

function headerStart(opener: SyntaxNode): number | undefined {
  return opener.name === "LuauThenKeyword" ? ifHeaderStart(opener) : loopHeaderStart(opener);
}

function followsLineComment(document: SparkdownDocument, tree: Tree, pos: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (COMMENT_NODE_REGEX.test(node.name)) return !blockCommentOpener(document.read(node.from, node.to));
  }
  return false;
}

function lineBreaksIn(document: SparkdownDocument, tree: Tree, { from, to }: Span): Span[] | undefined {
  const breaks: Span[] = [];
  for (const run of document.read(from, to).matchAll(/\s+/g)) {
    if (!run[0].includes("\n")) continue;
    const at = from + run.index;
    if (insideNode(tree, at, LITERAL_NODE_REGEX)) continue;
    if (followsLineComment(document, tree, at)) return undefined;
    breaks.push({ from: at, to: at + run[0].length });
  }
  return breaks;
}

const isInside = (inner: Span, outer: Span): boolean =>
  outer !== inner && outer.from <= inner.from && inner.to <= outer.to;

export function joinHeaders({ document, tree, changes, nodes }: Rewrite): Span[] {
  const headers: BrokenHeader[] = [];
  for (const opener of nodes) {
    const start = headerStart(opener);
    if (start === undefined || start >= opener.from) continue;
    const breaks = lineBreaksIn(document, tree, { from: start, to: opener.from });
    if (!breaks?.length) continue;
    const lineStart = document.offsetAt({ line: document.lineAt(start), character: 0 });
    if (document.read(lineStart, opener.to).replace(/\s+/g, " ").length > HEADER_LINE_BUDGET) continue;
    const from = lineStart + document.read(lineStart, start).trimEnd().length;
    if (changes.accepts({ from, to: opener.from })) headers.push({ from, to: opener.from, breaks });
  }
  const outermost = headers.filter((header) => !headers.some((other) => isInside(header, other)));
  for (const { breaks } of outermost) {
    for (const lineBreak of breaks) changes.push(lineBreak, " ");
  }
  return outermost;
}
