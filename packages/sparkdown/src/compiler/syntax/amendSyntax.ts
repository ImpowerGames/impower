import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { AmendMode } from "../types/definitionTypes";
import { keywordBraceBody, skippedHeaderToken } from "./braceBlocks";
import { findChildByName, findFrom } from "./cstTraversal";
import {
  type ConfigDefineKind,
  configDefineBodyKind,
  configDefineKind,
  defineHeader,
  defineWrittenKindNode,
  isOwnKeywordDeclaration,
  readsToItsBody,
} from "./defineSyntax";

type Read = (from: number, to: number) => string;

export const KIND_DEFAULTS = "$default";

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

export function amendModeOf(declaration: SyntaxNodeLike, read: Read): AmendMode | undefined {
  const keyword = amendKeywordNode(declaration);
  const word = keyword ? read(keyword.from, keyword.to).trim() : "";
  return isAmendKeyword(word) ? word : undefined;
}

export function configKindOf(define: SyntaxNodeLike, read: Read): ConfigDefineKind | null {
  return (amendKeywordNode(define) ? configDefineBodyKind : configDefineKind)(define, read);
}

export function configDefinitionName(define: SyntaxNodeLike, read: Read): string {
  if (!defineWrittenKindNode(define)) return KIND_DEFAULTS;
  const name = getDescendent("LuauDefineName", defineHeader(define) ?? define);
  return name ? read(name.from, name.to).trim() : "";
}

export function configDeclarationAt(
  stack: readonly SyntaxNode[],
  read: Read,
): { kind: ConfigDefineKind; name: string; node: SyntaxNode } | null {
  for (const node of stack) {
    if (node.name !== "LuauDefine") continue;
    const kind = configKindOf(node, read);
    return kind ? { kind, name: configDefinitionName(node, read), node } : null;
  }
  return null;
}
