import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { AmendMode } from "../types/definitionTypes";
import { keywordBraceBody, skippedHeaderToken } from "./braceBlocks";
import { findChildByName, findFrom } from "./cstTraversal";
import { isOwnKeywordDeclaration, readsToItsBody } from "./defineSyntax";

export const AMEND_KEYWORDS: readonly AmendMode[] = ["override", "replace"];

export const isAmendKeyword = (word: string): word is AmendMode => AMEND_KEYWORDS.some((keyword) => keyword === word);

export function amendKeywordNode<N extends SyntaxNodeLike>(declaration: N): NodeOf<N> | null {
  if (declaration.name !== "LuauDefine" && !isOwnKeywordDeclaration(declaration.name)) return null;
  const begin = findChildByName(declaration, `${declaration.name}_begin`);
  return begin && (findFrom(begin, ({ name }) => name === "LuauAmendKeyword") as NodeOf<N> | null);
}

export const isReadAmendment = (declaration: SyntaxNodeLike): boolean =>
  isOwnKeywordDeclaration(declaration.name)
    ? keywordBraceBody(declaration) !== null && skippedHeaderToken(declaration) === null
    : readsToItsBody(declaration);

export function namesAmendedTarget(name: SyntaxNodeLike): boolean {
  for (let above = name.parent; above; above = above.parent) {
    if (above.name === "LuauDefine" || isOwnKeywordDeclaration(above.name)) return amendKeywordNode(above) !== null;
  }
  return false;
}

export function amendModeOf(
  declaration: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): AmendMode | undefined {
  const keyword = amendKeywordNode(declaration);
  const word = keyword ? read(keyword.from, keyword.to).trim() : "";
  return isAmendKeyword(word) ? word : undefined;
}
