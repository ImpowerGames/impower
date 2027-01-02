import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";

export const WHITESPACE_NODES = nodeNameSet([
  "Newline",
  "Whitespace",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "TrailingWhitespace",
]);

export const COMMENT_NODE_REGEX = /Comment$/;

export function insideNode(tree: Tree, pos: number, regex: RegExp): boolean {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (n.from < pos && regex.test(n.name)) return true;
  }
  return false;
}
