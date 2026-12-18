import type { SyntaxNode, Tree } from "@lezer/common";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { braceBodyHolds } from "./braceBlocks";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { findChildByName } from "./findChildByName";
import { nodeNameSet } from "./nodeNameSet";

const DEFINE_MEMBER_CONTENT =nodeNameSet(["LuauDefine_content", "LuauDefineBody_content"]);

export const OWN_KEYWORD_KINDS: ReadonlySet<string> = new Set(["layout", "component", "screen"]);

export type ConfigDefineKind = "style" | "animation" | "theme" | "framing" | "morph" | "stream";

const CONFIG_DEFINE_KINDS: ReadonlySet<string> = new Set<ConfigDefineKind>([
  "style",
  "animation",
  "theme",
  "framing",
  "morph",
  "stream",
]);

export function isConfigDefineKind(kind: string): kind is ConfigDefineKind {
  return CONFIG_DEFINE_KINDS.has(kind);
}

export function configKindAt(
  stack: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (const node of stack) {
    if (node.name === "LuauDefine") return configDefineKind(node, read);
  }
  return null;
}

export function configDeclarationAt(
  stack: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): { kind: ConfigDefineKind; node: SyntaxNode } | null {
  for (const node of stack) {
    if (node.name === "LuauDefine") {
      const kind = configDefineKind(node, read);
      return kind ? { kind, node } : null;
    }
  }
  return null;
}

export function configDefineKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  const kind = defineWrittenKindNode(define);
  const text = kind ? read(kind.from, kind.to).trim() : "";
  return isConfigDefineKind(text) ? text : null;
}

export function configDefineBodyKind(
  define: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  const explicit = configDefineKind(define, read);
  if (explicit) return explicit;
  const header = defineHeader(define);
  if (!header || writtenKindOf(header) || getDescendent("LuauDefineParentName", header)) return null;
  const name = getDescendent("LuauDefineName", header);
  const text = name ? read(name.from, name.to).trim() : "";
  return isConfigDefineKind(text) ? text : null;
}

export function configDefineKindAround(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauDefine") return configDefineKind(parent, read);
  }
  return null;
}

export function configDefineBodyKindAround(
  node: SyntaxNodeLike,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauDefine") return configDefineBodyKind(parent, read);
  }
  return null;
}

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

const writtenKindOf = (header: LinkedNode | null | undefined): LinkedNode | null =>
  (header && getDescendent("LuauDefineKindName", header)) ?? null;

const kindOfHeader = (header: LinkedNode | null | undefined): LinkedNode | null =>
  writtenKindOf(header) ?? (header && getDescendent("LuauDefineParentName", header)) ?? null;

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

export const defineKindNode = ((define: LinkedNode): LinkedNode | null => kindOfHeader(headerOf(define))) as NodeStep;

export const defineWrittenKindNode = ((define: LinkedNode): LinkedNode | null => writtenKindOf(headerOf(define))) as NodeStep;

export const defineParentNode = ((define: LinkedNode): LinkedNode | null => {
  const header = headerOf(define);
  return (writtenKindOf(header) && getDescendent("LuauDefineParentName", header!)) ?? null;
}) as NodeStep;

export const headerKindNode = kindOfHeader as OptionalNodeStep;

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
    return getDescendent(["LuauDefineParenKey", "LuauTableIndexDeclaration", "LuauVariableName", "LuauDefineKeywordKey"], begin) ?? null;
  }
  const paren = findChildByName(content, "LuauDefineParenKeyAssignment");
  return paren ? (getDescendent("LuauDefineParenKey", paren) ?? null) : null;
}) as NodeStep;

export function defineBlockPathAt(
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): string[] {
  const path: string[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name !== "LuauDefineBlock" || offset <= node.from || !braceBodyHolds(node, offset)) continue;
    const assignment = node.parent?.parent;
    const property = assignment?.name === "LuauDefineBlockAssignment" ? assignment.parent?.parent : null;
    const key = property ? propertyKeyNode(property) : null;
    if (key) {
      path.unshift(key.name === "LuauDefineParenKey" ? parenKeyText(key, read) : read(key.from, key.to).trim());
      continue;
    }
    path.unshift("0");
  }
  return path;
}