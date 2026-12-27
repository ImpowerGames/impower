import { flowBlocksAround, flowPathOf, statementHolding } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";

export const getParentSectionPath = (
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  read: (from: number, to: number) => string,
): string[] => {
  const statement = stack[0] && statementHolding(stack[0]);
  if (!statement) return [];
  return flowPathOf(flowBlocksAround(statement).filter((block) => block.from < statement.from), read);
};
