import type { SyntaxNode, Tree } from "@lezer/common";
import type { DiagnosticDocument } from "../types/documentTypes";
import { containerValueNodes } from "../syntax/luauTreeHelpers";
import { AstExprConstantString, QuoteStyle } from "../typecheck/luau/Ast";
import { type LuauDocumentCache, readLuauExpression } from "../typecheck/bridge/readLuauAst";
import { findWithin } from "../syntax/declarations";
import { defineKindNode, defineMemberContent, defineParentNode, parenKeyText, propertyKeyNode } from "../syntax/defineSyntax";
import { amendModeOf } from "../syntax/amendSyntax";
import { stringLiteralValue } from "../syntax/literals";

import type { DefinitionDeclaration } from "../types/inspectionTypes";

export function readPropertyKey(
  document: DiagnosticDocument,
  property: SyntaxNode,
  cache?: LuauDocumentCache,
): string | undefined {
  const content = property.getChild("LuauPropertyDefinition_content") ?? property;
  const fieldKey = propertyKeyNode(property);
  if (fieldKey?.name === "LuauDefineParenKey") {
    return parenKeyText(fieldKey, (from, to) => document.read(from, to));
  }
  if (fieldKey?.name === "LuauVariableName" || fieldKey?.name === "LuauDefineKeywordKey") return document.read(fieldKey.from, fieldKey.to).trim();
  const bracket = fieldKey?.name === "LuauTableIndexDeclaration" ? fieldKey : content.getChild("LuauBracketKeyAssignment");
  if (bracket) {
    const index = bracket.name === "LuauTableIndexDeclaration" ? bracket : findWithin(bracket, "LuauTableIndexDeclaration");
    if (!index) return undefined;
    const { expr, errors } = readLuauExpression(containerValueNodes(index), document.getText(), cache);
    if (errors.length || !(expr instanceof AstExprConstantString)) return undefined;
    const { begin, end } = expr.location;
    return stringLiteralValue(document.getText({
      start: { line: begin.line, character: begin.column },
      end: { line: end.line, character: end.column },
    }), expr.quoteStyle === QuoteStyle.QuotedRaw);
  }
  const begin = property.getChild("LuauPropertyDefinition_begin");
  const assignment = content.getChild("LuauVariableAssignment") ?? content.getChild("LuauPropertyColonAssignment");
  const key = (begin && findWithin(begin, "LuauDefineKeywordKey")) ??
    (assignment && findWithin(assignment, "LuauVariableName"));
  return key ? document.read(key.from, key.to).trim() : undefined;
}

export function defineDeclarationAt(
  document: DiagnosticDocument,
  tree: Tree,
  line: number,
): DefinitionDeclaration | null {
  if (line < 0 || line >= document.lineCount) return null;
  const from = document.offsetAt({ line, character: 0 });
  const to = line + 1 < document.lineCount
    ? document.offsetAt({ line: line + 1, character: 0 })
    : document.length;
  let selection: DefinitionDeclaration | null = null;
  tree.iterate({
    from,
    to,
    enter: ({ name, node }) => {
      if (name !== "LuauDefine") return;
      const start = document.positionAt(node.from);
      const end = document.positionAt(Math.max(node.from, node.to - 1));
      if (start.line > line || end.line < line) return false;
      const header = node.getChild("LuauDefine_begin");
      const kindNode = defineKindNode(node);
      const parentNode = defineParentNode(node);
      const identifier = header && findWithin(header, "LuauDefineName");
      if (!identifier) return false;
      const defineName = document.read(identifier.from, identifier.to).trim();
      const content = defineMemberContent(node);
      let property: string | undefined;
      for (let child = content?.firstChild; child; child = child.nextSibling) {
        if (child.name !== "LuauPropertyDefinition" || child.from >= to || child.to <= from) continue;
        property = readPropertyKey(document, child) ?? property;
      }
      const kind = kindNode ? document.read(kindNode.from, kindNode.to).trim() : undefined;
      const amends = amendModeOf(node, (from, to) => document.read(from, to));
      const parent = parentNode && !amends ? document.read(parentNode.from, parentNode.to).trim() : undefined;
      selection = {
        uri: document.uri,
        version: document.version,
        name: defineName,
        ...(kind ? { kind } : {}),
        ...(parent ? { parent } : {}),
        ...(amends ? { amends } : {}),
        range: { start, end: document.positionAt(node.to) },
        property,
      };
      return false;
    },
  });
  return selection;
}

export function mapDeclarationStart(
  position: { line: number; character: number },
  change: { range?: { start: { line: number; character: number }; end: { line: number; character: number } }; text: string },
): { line: number; character: number } | null {
  if (!change.range) return null;
  const { start, end } = change.range;
  const before = (a: { line: number; character: number }, b: { line: number; character: number }) =>
    a.line < b.line || (a.line === b.line && a.character <= b.character);
  if (!before(end, position)) {
    return before(start, position) ? null : position;
  }
  const inserted = change.text.split(/\r\n|\r|\n/);
  const added = inserted.length - 1;
  if (end.line !== position.line) {
    return { line: position.line + added - (end.line - start.line), character: position.character };
  }
  const reach = added ? inserted[added]!.length : start.character + change.text.length;
  return { line: start.line + added, character: reach + position.character - end.character };
}
