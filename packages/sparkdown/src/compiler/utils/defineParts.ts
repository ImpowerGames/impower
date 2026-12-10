import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./findChildByName";
import { nodeNameSet } from "./nodeNameSet";

export const DEFINE_MEMBER_CONTENT = nodeNameSet(["LuauDefine_content", "LuauDefineBody_content"]);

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

export function defineBody(define: SyntaxNode): SyntaxNode | null {
  const content = findChildByName(define, "LuauDefine_content");
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name === "LuauDefineBody") return child;
  }
  return null;
}

export function defineMemberContent(define: SyntaxNode): SyntaxNode | null {
  const body = defineBody(define);
  return body ? findChildByName(body, "LuauDefineBody_content") : findChildByName(define, "LuauDefine_content");
}

export function defineOfMemberContent(content: SyntaxNode): SyntaxNode | null {
  if (content.name === "LuauDefine_content") return content.parent;
  if (content.name === "LuauDefineBody_content") return content.parent?.parent?.parent ?? null;
  return null;
}

export function isDefineMemberContent(node: SyntaxNode | null | undefined): boolean {
  return !!node && DEFINE_MEMBER_CONTENT.has(node.name);
}

export function defineHeader(define: SyntaxNode): SyntaxNode | null {
  const begin = findChildByName(define, "LuauDefine_begin");
  return (begin && getDescendent("LuauDefineNameAndInheritance", begin)) ?? null;
}

export function defineKindNode(define: SyntaxNode): SyntaxNode | null {
  const header = defineHeader(define);
  return (header && getDescendent("LuauDefineKindName", header)) ?? null;
}

export function defineParentNode(define: SyntaxNode): SyntaxNode | null {
  const header = defineHeader(define);
  return (header && getDescendent("LuauDefineParentName", header)) ?? null;
}

export function defineTypeNode(define: SyntaxNode): SyntaxNode | null {
  return headerTypeNode(defineHeader(define));
}

export function headerTypeNode(header: SyntaxNode | null | undefined): SyntaxNode | null {
  if (!header) return null;
  return getDescendent("LuauDefineParentName", header) ?? getDescendent("LuauDefineKindName", header) ?? null;
}

export function parenKeyText(keyNode: SyntaxNode, read: (from: number, to: number) => string): string {
  const open = findChildByName(keyNode, "LuauDefineParenKey_begin");
  const close = findChildByName(keyNode, "LuauDefineParenKey_end");
  const to = close && close.to > close.from ? close.from : keyNode.to;
  return read(open ? open.to : keyNode.from, to).trim();
}

export function propertyKeyNode(property: SyntaxNode): SyntaxNode | null {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (!content) return null;
  const block = findChildByName(content, "LuauDefineBlockAssignment");
  const begin = block ? findChildByName(block, "LuauDefineBlockAssignment_begin") : null;
  if (begin) {
    return getDescendent(["LuauDefineParenKey", "LuauTableIndexDeclaration", "LuauVariableName"], begin) ?? null;
  }
  const paren = findChildByName(content, "LuauDefineParenKeyAssignment");
  return paren ? (getDescendent("LuauDefineParenKey", paren) ?? null) : null;
}

export function isBraceDefine(define: SyntaxNode): boolean {
  return !!defineHeader(define) && !isWithDefine(define);
}

export function isWithDefine(define: SyntaxNode): boolean {
  const begin = findChildByName(define, "LuauDefine_begin");
  return !!begin && !!getDescendent("LuauWithKeyword", begin);
}
