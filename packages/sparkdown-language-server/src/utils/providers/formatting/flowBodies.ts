import { endKeywordOf, flowBlocksAround } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";

export const outermostFlowAt = (tree: Tree | undefined, pos: number): SyntaxNode | undefined =>
  tree && flowBlocksAround(tree.resolveInner(pos, 1)).at(-1);

export const endsFlowBody = (tree: Tree | undefined, pos: number): boolean => {
  const flow = outermostFlowAt(tree, pos);
  return !flow || !endKeywordOf(flow);
};
