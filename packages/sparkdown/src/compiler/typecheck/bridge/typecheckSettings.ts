import type { Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { amendModeOf } from "../../syntax/amendSyntax";
import { TYPECHECK_MODE_NAMES } from "../../types/typecheckModes";
import { defineMemberContent, defineKindNode, readsToItsBody } from "../../syntax/defineSyntax";

export interface TypecheckSetting {
  value: string;
  from: number;
  to: number;
}

type Read = (from: number, to: number) => string;

function descendant<N extends SyntaxNodeLike>(node: N, name: string): N | undefined {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === name) return c as N;
    const found = descendant(c as N, name);
    if (found) return found;
  }
  return undefined;
}

function descendants<N extends SyntaxNodeLike>(node: N, name: string, found: N[] = []): N[] {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === name) found.push(c as N);
    else descendants(c as N, name, found);
  }
  return found;
}

function trimmed(read: Read, from: number, to: number): TypecheckSetting {
  const text = read(from, to);
  const start = text.length - text.trimStart().length;
  const value = text.trim();
  return { value, from: from + start, to: from + start + value.length };
}

export function frontMatterTypecheckSetting(tree: Tree, read: Read): TypecheckSetting | undefined {
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "FrontMatter") continue;
    const setting = frontMatterSetting(node, read);
    if (setting) return setting;
  }
  return undefined;
}

export function frontMatterSetting(frontMatter: SyntaxNodeLike, read: Read): TypecheckSetting | undefined {
  for (const field of descendants(frontMatter, "FrontMatterField")) {
    const keyword = descendant(field, "FrontMatterFieldKeyword");
    if (!keyword || read(keyword.from, keyword.to).trim() !== "typecheck") continue;
    const value = descendant(field, "FrontMatterString");
    return value ? trimmed(read, value.from, value.to) : { value: "", from: keyword.to, to: keyword.to };
  }
  return undefined;
}

function writtenMode(define: SyntaxNodeLike, read: Read): TypecheckSetting | undefined {
  const members = defineMemberContent(define);
  for (let property = members?.firstChild ?? null; property; property = property.nextSibling) {
    if (property.name !== "LuauPropertyDefinition") continue;
    const variable = descendant(property, "LuauVariableName");
    const assignment = descendant(property, "LuauAssignmentOperation");
    if (!variable || !assignment || read(variable.from, variable.to) !== "mode") continue;
    const operator = descendant(assignment, "LuauAssignmentOperator");
    return trimmed(read, operator ? operator.to : assignment.from, assignment.to);
  }
  return undefined;
}

function definesTypecheck(node: SyntaxNodeLike, read: Read): boolean {
  if (node.name !== "LuauDefine") return false;
  const name = descendant(node, "LuauDefineName");
  const kind = defineKindNode(node);
  return !!name && !!kind && read(name.from, name.to) === "typecheck" && read(kind.from, kind.to) === "config";
}

export function configTypecheckSetting(tree: Tree, read: Read): TypecheckSetting | undefined {
  let setting: TypecheckSetting | undefined;
  const amendments: SyntaxNodeLike[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (!definesTypecheck(node, read)) continue;
    if (amendModeOf(node, read)) amendments.push(node);
    else setting ??= writtenMode(node, read);
  }
  for (const amendment of amendments) {
    if (!readsToItsBody(amendment)) continue;
    const mode = writtenMode(amendment, read);
    if (mode || amendModeOf(amendment, read) === "replace") setting = mode;
  }
  return setting;
}

export function unknownModeMessage(value: string): string {
  return `Unknown type checking mode ${JSON.stringify(value)}; the modes are ${TYPECHECK_MODE_NAMES.map((m) => `"${m}"`).join(", ")}`;
}
