import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { nodeNameSet } from "../../syntax/ruleNames";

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

export function blanksEndingLineAfterChain(chain: SyntaxNode): SyntaxNode | undefined {
  const blanks =
    getDescendent("ExtraWhitespace", chain) ??
    (endsLineText(chain) ? getDescendent("RequiredWhitespace", chain) : undefined);
  return blanks ?? undefined;
}
