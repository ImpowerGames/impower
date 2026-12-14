import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./findChildByName";
import { nodeNameSet } from "./nodeNameSet";

const DEFINE_MEMBER_CONTENT =nodeNameSet(["LuauDefine_content", "LuauDefineBody_content"]);

export const OWN_KEYWORD_KINDS: ReadonlySet<string> = new Set([
  "style",
  "animation",
  "theme",
  "framing",
  "morph",
  "stream",
  "layout",
  "component",
  "screen",
]);

type NodeStep = <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

type OptionalNodeStep = <N extends SyntaxNodeLike>(node: N | null | undefined) => NodeOf<N> | null;

const bodyOf = (define: LinkedNode): LinkedNode | null => {
  const content = findChildByName(define, "LuauDefine_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauDefineBody") return child;
  }
  return null;
};

const headerOf = (define: LinkedNode): LinkedNode | null => {
  const begin = findChildByName(define, "LuauDefine_begin");
  return (begin && getDescendent("LuauDefineNameAndInheritance", begin)) ?? null;
};

const typeOfHeader = (header: LinkedNode | null | undefined): LinkedNode | null => {
  if (!header) return null;
  return getDescendent("LuauDefineParentName", header) ?? getDescendent("LuauDefineKindName", header) ?? null;
};

export const defineBody = bodyOf as NodeStep;

export const defineMemberContent = ((define: LinkedNode): LinkedNode | null => {
  const body = bodyOf(define);
  return body ? findChildByName(body, "LuauDefineBody_content") : findChildByName(define, "LuauDefine_content");
}) as NodeStep;

export const defineOfMemberContent = ((content: LinkedNode): LinkedNode | null => {
  if (content.name === "LuauDefine_content") return content.parent;
  if (content.name === "LuauDefineBody_content") return content.parent?.parent?.parent ?? null;
  return null;
}) as NodeStep;

export function isDefineMemberContent(node: SyntaxNodeLike | null | undefined): boolean {
  return !!node && DEFINE_MEMBER_CONTENT.has(node.name);
}

export const defineHeader = headerOf as NodeStep;

export const defineKindNode = ((define: LinkedNode): LinkedNode | null => {
  const header = headerOf(define);
  return (header && getDescendent("LuauDefineKindName", header)) ?? null;
}) as NodeStep;

export const defineParentNode = ((define: LinkedNode): LinkedNode | null => {
  const header = headerOf(define);
  return (header && getDescendent("LuauDefineParentName", header)) ?? null;
}) as NodeStep;

export const defineTypeNode = ((define: LinkedNode): LinkedNode | null => typeOfHeader(headerOf(define))) as NodeStep;

export const headerTypeNode = typeOfHeader as OptionalNodeStep;

export function parenKeyText(keyNode: SyntaxNodeLike, read: (from: number, to: number) => string): string {
  const text = getDescendent("LuauDefineParenKeyText", keyNode as LinkedNode);
  return text ? read(text.from, text.to).trim() : "";
}

export const propertyKeyNode = ((property: LinkedNode): LinkedNode | null => {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (!content) return null;
  const block = findChildByName(content, "LuauDefineBlockAssignment");
  const begin = block ? findChildByName(block, "LuauDefineBlockAssignment_begin") : null;
  if (begin) {
    return getDescendent(["LuauDefineParenKey", "LuauTableIndexDeclaration", "LuauVariableName"], begin) ?? null;
  }
  const paren = findChildByName(content, "LuauDefineParenKeyAssignment");
  return paren ? (getDescendent("LuauDefineParenKey", paren) ?? null) : null;
}) as NodeStep;

export function isWithDefine(define: SyntaxNodeLike): boolean {
  const begin = findChildByName(define as LinkedNode, "LuauDefine_begin");
  return !!begin && !!getDescendent("LuauWithKeyword", begin);
}
