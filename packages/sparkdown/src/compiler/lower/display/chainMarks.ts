import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { nodeNameSet } from "../../syntax/ruleNames";

type Blanks = { readonly from: number; readonly to: number };

const LINE_END: ReadonlySet<string> = nodeNameSet(["Newline"]);

const PLAYS_NO_TEXT: ReadonlySet<string> = nodeNameSet([
  "SparkdownInlineComment",
  "SparkdownBlockComment",
  "Tags",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
]);

const BLANK_AFTER_ESCAPE: ReadonlySet<string> = nodeNameSet(["Whitespace"]);

const BLANKS: ReadonlySet<string> = new Set([" ", "\t"]);

function nodeStartingAt(
  within: SyntaxNode,
  pos: number,
  names: ReadonlySet<string>,
): SyntaxNode | undefined {
  let found: SyntaxNode | undefined;
  for (let node: SyntaxNode | null = within.resolveInner(pos, 1); node?.from === pos; node = node.parent) {
    if (names.has(node.name)) found = node;
  }
  return found;
}

function fileEnd(node: SyntaxNode): number {
  let top = node;
  while (top.parent) top = top.parent;
  return top.to;
}

function endsLineText(node: SyntaxNode): boolean {
  let pos = node.to;
  for (;;) {
    const after = nodeStartingAt(node, pos, PLAYS_NO_TEXT);
    if (!after || after.to === pos) break;
    pos = after.to;
  }
  return pos === fileEnd(node) || !!nodeStartingAt(node, pos, LINE_END);
}

function blanksOfChain(chain: SyntaxNode): Blanks | undefined {
  return getDescendent("ExtraWhitespace", chain) ?? getDescendent("RequiredWhitespace", chain) ?? undefined;
}

function blanksOfEscape(escape: SyntaxNode, read: (from: number, to: number) => string): Blanks | undefined {
  const mark = getDescendent("EscapeMark", escape);
  if (!mark || !BLANKS.has(read(mark.to, escape.to))) return undefined;
  return { from: mark.to, to: nodeStartingAt(escape, escape.to, BLANK_AFTER_ESCAPE)?.to ?? escape.to };
}

export function blanksEndingLineAfterChainMark(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): Blanks | undefined {
  const blanks =
    node.name === "Chain" ? blanksOfChain(node) : node.name === "Escape" ? blanksOfEscape(node, read) : undefined;
  return blanks && endsLineText(node) ? blanks : undefined;
}
