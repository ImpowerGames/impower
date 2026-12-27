import { flowBlockHeader, statementHolding } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { flowBlocksAround } from "./flowBlocksAround";

export const getParentSectionPath = (
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  read: (from: number, to: number) => string,
): string[] => {
  const statement = stack[0] && statementHolding(stack[0]);
  if (!statement) return [];
  return flowBlocksAround(statement)
    .filter((block) => block.from < statement.from)
    .reverse()
    .flatMap((block) => {
      const name = getDescendent(["SceneDeclarationName", "BranchDeclarationName"], flowBlockHeader(block));
      return name ? [read(name.from, name.to)] : [];
    });
};
