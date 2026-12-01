import type { SyntaxNode, Tree } from "@lezer/common";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import { containerValueNodes } from "../lower/expression/lowerExpression";
import { AstExprConstantString, QuoteStyle } from "../typecheck/Ast";
import { readLuauExpression } from "../typecheck/readLuauAst";
import type { Range } from "../types/SparkDiagnostic";
import type { SparkProgram } from "../types/SparkProgram";
import { findWithin } from "./declarationOnly";
import { getContextEntry } from "./getContextEntry";
import { stringLiteralValue } from "./stringLiteralValue";

export const SYNTH_TYPE = "synth";

export interface SynthDeclaration {
  uri: string;
  version: number;
  name: string;
  ordinal?: number;
  header?: string;
  parent?: string;
  defaultSynth?: true;
  range: Range;
  property?: string;
}

export function readPropertyKey(document: SparkdownDocument, property: SyntaxNode): string | undefined {
  const content = property.getChild("LuauPropertyDefinition_content") ?? property;
  const bracket = content.getChild("LuauBracketKeyAssignment");
  if (bracket) {
    const index = findWithin(bracket, "LuauTableIndexDeclaration");
    if (!index) return undefined;
    const { expr, errors } = readLuauExpression(containerValueNodes(index), document.getText());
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
  document: SparkdownDocument,
  tree: Tree,
  line: number,
): SynthDeclaration | null {
  if (line < 0 || line >= document.lineCount) return null;
  const from = document.offsetAt({ line, character: 0 });
  const to = line + 1 < document.lineCount
    ? document.offsetAt({ line: line + 1, character: 0 })
    : document.length;
  let selection: SynthDeclaration | null = null;
  tree.iterate({
    from,
    to,
    enter: ({ name, node }) => {
      if (name !== "LuauDefine") return;
      const start = document.positionAt(node.from);
      const end = document.positionAt(Math.max(node.from, node.to - 1));
      if (start.line > line || end.line < line) return false;
      const header = node.getChild("LuauDefine_begin");
      const type = header && findWithin(header, "LuauDefineParentName");
      const identifier = header && findWithin(header, "LuauDefineName");
      if (!identifier) return false;
      const defineName = document.read(identifier.from, identifier.to).trim();
      const content = node.getChild("LuauDefine_content");
      let property: string | undefined;
      for (let child = content?.firstChild; child; child = child.nextSibling) {
        if (child.name !== "LuauPropertyDefinition" || child.from >= to || child.to <= from) continue;
        property = readPropertyKey(document, child) ?? property;
      }
      const parent = type ? document.read(type.from, type.to).trim() : undefined;
      selection = {
        uri: document.uri,
        version: document.version,
        name: defineName,
        parent,
        range: { start, end: document.positionAt(node.to) },
        property,
      };
      return false;
    },
  });
  return selection;
}

export function withDeclarationIdentity(document: SparkdownDocument, tree: Tree, declaration: SynthDeclaration): SynthDeclaration {
  const { line } = declaration.range.start;
  const header = document.getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } }).trim();
  const ordinal = sameNamedBefore(document, tree, declaration.name, document.offsetAt(declaration.range.start));
  return { ...declaration, ordinal, header };
}

function sameNamedBefore(document: SparkdownDocument, tree: Tree, name: string, before: number) {
  let count = 0;
  tree.iterate({
    to: before,
    enter: ({ name: kind, node }) => {
      if (node.from >= before) return false;
      if (kind !== "LuauDefine") return;
      const header = node.getChild("LuauDefine_begin");
      const identifier = header && findWithin(header, "LuauDefineName");
      if (identifier && document.read(identifier.from, identifier.to).trim() === name) count++;
      return false;
    },
  });
  return count;
}

export function declarationKind(
  declaration: SynthDeclaration,
  program?: SparkProgram,
): "synth" | "other" | "missing" {
  const { parent } = declaration;
  if (!parent) return declaration.name === SYNTH_TYPE ? "synth" : "other";
  if (parent === SYNTH_TYPE) return "synth";

  const definitions = program?.chunks?.tables?.structDefinitions ?? program?.context;
  if (!definitions || !getContextEntry(definitions, parent, declaration.name)) return "missing";
  const parents = program?.defineBindings;
  const visited = new Set<string>();
  let type = parent;
  while (type !== SYNTH_TYPE) {
    if (visited.has(type) || getContextEntry(program?.context, type, "$default")) return "other";
    visited.add(type);
    const next = parents?.get(type)?.parent;
    if (!next) return "missing";
    type = next;
  }
  return "synth";
}

export function asSynthDeclaration(
  declaration: SynthDeclaration | null,
  program?: SparkProgram,
): SynthDeclaration | null {
  if (!declaration || declarationKind(declaration, program) !== "synth") return null;
  return !declaration.parent ? { ...declaration, defaultSynth: true } : declaration;
}
