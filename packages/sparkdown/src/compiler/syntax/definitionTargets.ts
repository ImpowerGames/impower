import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { isLibraryFunctionName } from "../../program/stdlib/libraryFunctionNames";
import type { DefinitionTarget } from "../types/definitionTypes";
import { KIND_DEFAULTS } from "./amendSyntax";
import { keywordBraceBody, skippedHeaderToken } from "./braceBlocks";
import { defineBody, defineHeader, defineWrittenKindNode, firstUnexpectedHeaderToken, OWN_KEYWORD_KINDS, ownKeywordNode } from "./defineSyntax";

type TextOf = (node: SyntaxNodeLike) => string;

export interface DefinitionHeader<N> {
  readonly target: DefinitionTarget;
  readonly nameNode: N;
  readonly kindNode: N | null;
}

export const namesLibraryFunction = ({ type, name }: DefinitionTarget): boolean => name === KIND_DEFAULTS && isLibraryFunctionName(type);

function keywordHeader(node: LinkedNode, kindNode: LinkedNode, textOf: TextOf): DefinitionHeader<LinkedNode> | undefined {
  const nameNode = getDescendent("LuauDefineName", node);
  const name = nameNode && textOf(nameNode).trim();
  if (!nameNode || !name || !keywordBraceBody(node) || skippedHeaderToken(node)) return undefined;
  return { target: { type: textOf(kindNode).trim(), name }, nameNode, kindNode };
}

function kindHeader(node: LinkedNode, textOf: TextOf): DefinitionHeader<LinkedNode> | undefined {
  const header = defineHeader(node);
  const nameNode = header && getDescendent("LuauDefineName", header);
  const named = nameNode && textOf(nameNode).trim();
  if (!nameNode || !named || firstUnexpectedHeaderToken(node)?.name !== "LuauDefineBody" || !defineBody(node)) return undefined;
  const kindNode = defineWrittenKindNode(node);
  if (!kindNode && getDescendent("LuauDefineParentName", header)) return undefined;
  const type = kindNode ? textOf(kindNode).trim() : named;
  return OWN_KEYWORD_KINDS.has(type) ? undefined : { target: { type, name: kindNode ? named : KIND_DEFAULTS }, nameNode, kindNode };
}

export const definitionHeaderOf = ((node: LinkedNode, textOf: TextOf): DefinitionHeader<LinkedNode> | undefined => {
  const keyword = ownKeywordNode(node) as LinkedNode | undefined;
  return keyword ? keywordHeader(node, keyword, textOf) : kindHeader(node, textOf);
}) as <N extends SyntaxNodeLike>(node: N, textOf: TextOf) => DefinitionHeader<NodeOf<N>> | undefined;
