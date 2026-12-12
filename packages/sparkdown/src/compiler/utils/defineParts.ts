import type { SyntaxNode, Tree } from "@lezer/common";
import { braceBodyHolds, defineFieldTableHolds, isDefineFieldTable } from "./braceBlocks";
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

const KEYWORD_CONFIG_KINDS: Readonly<Record<string, ConfigDefineKind>> = {
  LuauStyle: "style",
  LuauAnimation: "animation",
  LuauTheme: "theme",
  LuauFraming: "framing",
  LuauMorph: "morph",
  LuauStream: "stream",
};

export function configKindAt(
  stack: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (const node of stack) {
    const keyword = KEYWORD_CONFIG_KINDS[node.name];
    if (keyword) return keyword;
    if (node.name === "LuauDefine") return configDefineKind(node, read);
  }
  return null;
}

export function configDeclarationAt(
  stack: readonly SyntaxNode[],
  read: (from: number, to: number) => string,
): { kind: ConfigDefineKind; node: SyntaxNode } | null {
  for (const node of stack) {
    const keyword = KEYWORD_CONFIG_KINDS[node.name];
    if (keyword) return { kind: keyword, node };
    if (node.name === "LuauDefine") {
      const kind = configDefineKind(node, read);
      return kind ? { kind, node } : null;
    }
  }
  return null;
}

export function configDefineKind(
  define: SyntaxNode,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  const kind = defineKindNode(define);
  const text = kind ? read(kind.from, kind.to).trim() : "";
  return isConfigDefineKind(text) ? text : null;
}

export function configDefineKindAround(
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): ConfigDefineKind | null {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "LuauDefine") return configDefineKind(parent, read);
  }
  return null;
}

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
  const text = getDescendent("LuauDefineParenKeyText", keyNode);
  return text ? read(text.from, text.to).trim() : "";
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

export function isWithDefine(define: SyntaxNode): boolean {
  const begin = findChildByName(define, "LuauDefine_begin");
  return !!begin && !!getDescendent("LuauWithKeyword", begin);
}

function fieldTableKey(table: SyntaxNode, read: (from: number, to: number) => string): string {
  const operation = table.parent?.name === "LuauAssignmentOperation_content" ? table.parent.parent : null;
  const holder = operation?.parent;
  if (!operation || !holder) return "0";
  if (holder.name === "LuauTable_content") {
    const key = operation.prevSibling;
    return key && key.name === "LuauAccessPath" ? read(key.from, key.to).trim() : "0";
  }
  const property = holder.name === "LuauPropertyDefinition_content" ? holder.parent : holder.parent?.parent?.parent;
  const paren = property ? propertyKeyNode(property) : null;
  if (paren) return paren.name === "LuauDefineParenKey" ? parenKeyText(paren, read) : read(paren.from, paren.to).trim();
  const assignment = holder.name === "LuauVariableAssignment_content" ? holder.parent : null;
  const name = assignment ? getDescendent("LuauVariableName", assignment) : null;
  return name && name.to <= operation.from ? read(name.from, name.to).trim() : "0";
}

export function defineFieldTableAt(tree: Tree, offset: number, read: (from: number, to: number) => string): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name === "LuauTable" && isDefineFieldTable(node) && defineFieldTableHolds(node, offset)) {
      return !!configDefineKindAround(node, read);
    }
    if (node.name === "LuauDefineBlock" && offset > node.from && braceBodyHolds(node, offset)) return false;
    if (node.name === "LuauDefine") return false;
  }
  return false;
}

export function defineBlockPathAt(
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): string[] {
  const path: string[] = [];
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node; node = node.parent) {
    if (node.name === "LuauTable" && isDefineFieldTable(node) && defineFieldTableHolds(node, offset) && configDefineKindAround(node, read)) {
      path.unshift(fieldTableKey(node, read));
      continue;
    }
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