import { flowBlockHolding } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode } from "@lezer/common";

export const flowBlocksAround = (node: SyntaxNode): SyntaxNode[] => {
  const blocks: SyntaxNode[] = [];
  for (let block = flowBlockHolding(node); block; block = block.parent && flowBlockHolding(block.parent)) blocks.push(block);
  return blocks;
};
