import { declarationKind } from "@impower/sparkdown/src/compiler/inspector";
import { defineKindNode, defineParentNode } from "@impower/sparkdown/src/compiler/syntax";
import { type DefinitionDeclaration, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";

export const LIST_ITEM = "[]";

const ENTRY_BOUNDARIES: ReadonlySet<string> = new Set([
  "LuauTable_content",
  "LuauAssignmentOperation",
  "LuauPropertyDefinition",
  "LuauDefine",
]);

const isTrivia = (node: SyntaxNode): boolean =>
  node.name === "ExtraWhitespace" || node.name === "Newline" || node.name.endsWith("Comment");

const previousSibling = (node: SyntaxNode): SyntaxNode | null => {
  let sibling = node.prevSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.prevSibling;
  return sibling;
};

export const nextSibling = (node: SyntaxNode): SyntaxNode | null => {
  let sibling = node.nextSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.nextSibling;
  return sibling;
};

const ancestorNamed = (node: SyntaxNode, name: string): SyntaxNode | null => {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) {
    if (cursor.name === name) return cursor;
    if (ENTRY_BOUNDARIES.has(cursor.name) || cursor.name === "LuauTable") return null;
  }
  return null;
};

export const tableEntryKey = (key: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const name = key.name === "LuauAccessPath" ? read(key.from, key.to).trim() : "";
  return /^[A-Za-z_]\w*$/.test(name) ? name : null;
};

const tableKey = (
  table: SyntaxNode,
  read: (from: number, to: number) => string,
  listItems: boolean,
): string | null => {
  const parent = table.parent;
  if (listItems && parent?.name === "LuauTable_content") return LIST_ITEM;
  if (parent?.name !== "LuauAssignmentOperation_content") return null;
  const operation = parent.parent;
  const holder = operation?.parent;
  if (!operation || !holder) return null;
  if (holder.name === "LuauTable_content") {
    const key = previousSibling(operation);
    return key ? tableEntryKey(key, read) : null;
  }
  if (holder.name === "LuauVariableAssignment_content") {
    const assignment = holder.parent;
    const property = assignment?.parent?.parent;
    if (assignment?.name !== "LuauVariableAssignment" || property?.name !== "LuauPropertyDefinition") return null;
    const name = getDescendent("LuauVariableName", assignment);
    return name && name.from < operation.from ? read(name.from, name.to).trim() : null;
  }
  return null;
};

const blockKey = (block: SyntaxNode, read: (from: number, to: number) => string): string | null => {
  const assignment = block.parent?.parent;
  if (assignment?.name !== "LuauDefineBlockAssignment") return null;
  const begin = assignment.getChild("LuauDefineBlockAssignment_begin");
  const name = begin ? getDescendent("LuauVariableName", begin) : null;
  return name ? read(name.from, name.to).trim() : null;
};

export const defineFieldPath = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  listItems = false,
): string[] | null => {
  const path: string[] = [];
  for (let cursor: SyntaxNode | null = node; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauTable" || cursor.name === "LuauDefineBlock") {
      const key = cursor.name === "LuauTable" ? tableKey(cursor, read, listItems) : blockKey(cursor, read);
      if (key == null) return null;
      path.unshift(key);
    } else if (cursor.name === "LuauDefine") {
      return path;
    }
  }
  return null;
};

export interface DefineHeader {
  readonly node: SyntaxNode;
  readonly kind: string | undefined;
  readonly defineName: string;
  readonly resolvedKind: string | undefined;
}

export const enclosingDefineHeader = (
  node: SyntaxNode | null,
  read: (from: number, to: number) => string,
  program: SparkProgram | undefined,
): DefineHeader | null => {
  for (let cursor = node; cursor; cursor = cursor.parent) {
    if (cursor.name === "LuauDefine") {
      const kindNode = defineKindNode(cursor);
      const parentNode = defineParentNode(cursor);
      const nameNode = getDescendent("LuauDefineName", cursor);
      const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : undefined;
      const parent = parentNode ? read(parentNode.from, parentNode.to).trim() : undefined;
      const defineName = nameNode ? read(nameNode.from, nameNode.to).trim() : "";
      const declaration = {
        name: defineName,
        ...(kind ? { kind } : {}),
        ...(parent ? { parent } : {}),
      } as DefinitionDeclaration;
      return { node: cursor, kind, defineName, resolvedKind: declarationKind(declaration, program) };
    }
  }
  return null;
};

export const hoveredDefineFieldPath = (
  nameNode: SyntaxNode,
  read: (from: number, to: number) => string,
  listItems = false,
): { word: string; path: string[] } | null => {
  const word = read(nameNode.from, nameNode.to).trim();
  const assignment =
    ancestorNamed(nameNode, "LuauVariableAssignment_begin") ??
    ancestorNamed(nameNode, "LuauDefineBlockAssignment_begin");
  const accessPath = ancestorNamed(nameNode, "LuauAccessPath");
  if (assignment && ancestorNamed(assignment, "LuauPropertyDefinition")) {
    const parentPath = defineFieldPath(assignment.parent!, read, listItems);
    return parentPath ? { word, path: [...parentPath, word] } : null;
  }
  if (
    accessPath?.name === "LuauAccessPath" &&
    accessPath.parent?.name === "LuauTable_content" &&
    nextSibling(accessPath)?.name === "LuauAssignmentOperation" &&
    tableEntryKey(accessPath, read) === word
  ) {
    const parentPath = defineFieldPath(accessPath.parent.parent!, read, listItems);
    return parentPath ? { word, path: [...parentPath, word] } : null;
  }
  return null;
};
