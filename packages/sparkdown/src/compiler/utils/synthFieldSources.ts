import type { SyntaxNode, Tree } from "@lezer/common";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import {
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprTable,
  AstExprUnary,
  TableItemKind,
  UnaryOp,
  type AstExpr,
} from "../typecheck/Ast";
import { readLuauExpressionAfter } from "../typecheck/readLuauAst";
import type { Range } from "../types/SparkDiagnostic";
import { findWithin } from "./declarationOnly";
import { formatSynthNumber } from "./formatSynthNumber";
import { asSynthDeclaration, defineDeclarationAt, readPropertyKey } from "./synthDeclarationAt";
import type { SparkProgram } from "../types/SparkProgram";

export { formatSynthNumber };

export type SynthFieldValue = number | string | boolean;

export type SynthSetValue = SynthFieldValue | { readonly [key: string]: SynthFieldValue };

export interface SynthFieldSource {
  kind: "literal" | "expression" | "table";
  range: Range;
  value?: SynthFieldValue;
}

export type SynthFieldSources = Record<string, SynthFieldSource>;

export type SynthOperation =
  | { kind: "set"; path: readonly string[]; value: SynthSetValue; step?: number }
  | { kind: "reset"; path: readonly string[] };

export interface SynthTextEdit {
  range: Range;
  newText: string;
}

export type SynthEditResult = { edits: SynthTextEdit[] } | { refused: string };

interface Entry {
  key: string;
  from: number;
  to: number;
  valueFrom: number;
  valueTo: number;
  value: Value;
}

type Value =
  | { kind: "literal"; value: SynthFieldValue; text: string }
  | { kind: "expression" }
  | { kind: "table"; open: number; close: number; entries: Entry[] };

interface Body {
  define: SyntaxNode;
  headerEnd: number;
  entries: Entry[];
}

interface Change {
  from: number;
  to: number;
  insert: string;
}

const offsetOf = (document: SparkdownDocument, position: { line: number; column: number }) =>
  document.offsetAt({ line: position.line, character: position.column });

function literalOf(expr: AstExpr): SynthFieldValue | undefined {
  if (expr instanceof AstExprConstantNumber) return expr.malformed ? undefined : expr.value;
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantString) return expr.value;
  if (expr instanceof AstExprUnary && expr.op === UnaryOp.Minus &&
      expr.expr instanceof AstExprConstantNumber && !expr.expr.malformed) {
    return -expr.expr.value;
  }
  return undefined;
}

function readValue(document: SparkdownDocument, expr: AstExpr, from: number, to: number): Value {
  if (expr instanceof AstExprTable) {
    const entries: Entry[] = [];
    for (const item of expr.items) {
      if (item.kind !== TableItemKind.Record || !(item.key instanceof AstExprConstantString)) {
        return { kind: "expression" };
      }
      const valueFrom = offsetOf(document, item.value.location.begin);
      const valueTo = offsetOf(document, item.value.location.end);
      const keyFrom = offsetOf(document, item.key.location.begin);
      entries.push({
        key: item.key.value,
        from: Math.min(keyFrom, valueFrom),
        to: valueTo,
        valueFrom,
        valueTo,
        value: readValue(document, item.value, valueFrom, valueTo),
      });
    }
    return { kind: "table", open: from, close: to - 1, entries };
  }
  const literal = literalOf(expr);
  return literal === undefined ? { kind: "expression" } : { kind: "literal", value: literal, text: document.read(from, to) };
}

function propertyEntry(document: SparkdownDocument, property: SyntaxNode): Entry | undefined {
  const key = readPropertyKey(document, property);
  const assignment = findWithin(property, "LuauAssignmentOperation");
  const operator = assignment && findWithin(assignment, "LuauAssignmentOperator");
  if (!key || !assignment || !operator) return undefined;
  const content = assignment.getChild("LuauAssignmentOperation_content") ?? assignment;
  const text = document.getText();
  let valueTo = content.to;
  while (valueTo > operator.to && /\s/.test(text[valueTo - 1]!)) valueTo -= 1;
  let valueFrom = operator.to;
  while (valueFrom < valueTo && /\s/.test(text[valueFrom]!)) valueFrom += 1;
  const begin = property.getChild("LuauPropertyDefinition_begin");
  const from = begin ? begin.to : property.from;
  const { expr, errors } = readLuauExpressionAfter(valueFrom, text, valueTo);
  const value: Value = errors.length ? { kind: "expression" } : readValue(document, expr, valueFrom, valueTo);
  return { key, from, to: valueTo, valueFrom, valueTo, value };
}

export function defineNodeAt(tree: Tree, document: SparkdownDocument, line: number): SyntaxNode | undefined {
  if (line < 0 || line >= document.lineCount) return undefined;
  const from = document.offsetAt({ line, character: 0 });
  let found: SyntaxNode | undefined;
  tree.iterate({
    from,
    to: from,
    enter: ({ name, node }) => {
      if (found) return false;
      if (name !== "LuauDefine") return;
      if (document.positionAt(node.from).line === line) found = node;
      return false;
    },
  });
  return found;
}

function readBody(document: SparkdownDocument, define: SyntaxNode): Body {
  const header = define.getChild("LuauDefine_begin");
  const content = define.getChild("LuauDefine_content");
  const entries: Entry[] = [];
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name !== "LuauPropertyDefinition") continue;
    const entry = propertyEntry(document, child);
    if (entry) entries.push(entry);
  }
  return { define, headerEnd: header?.to ?? define.from, entries };
}

function collect(document: SparkdownDocument, entries: Entry[], prefix: string, into: SynthFieldSources) {
  for (const entry of entries) {
    const path = prefix ? `${prefix}.${entry.key}` : entry.key;
    const range = document.range(entry.valueFrom, entry.valueTo);
    if (entry.value.kind === "table") {
      into[path] = { kind: "table", range };
      collect(document, entry.value.entries, path, into);
    } else if (entry.value.kind === "literal") {
      into[path] = { kind: "literal", range, value: entry.value.value };
    } else {
      into[path] = { kind: "expression", range };
    }
  }
}

export function synthFieldSources(document: SparkdownDocument, define: SyntaxNode): SynthFieldSources {
  const sources: SynthFieldSources = {};
  collect(document, readBody(document, define).entries, "", sources);
  return sources;
}

function valueText(value: SynthSetValue, step?: number, previous?: string): string {
  if (typeof value === "number") return formatSynthNumber(value, step, previous);
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  const entries = Object.entries(value).map(([key, item]) => `${key} = ${valueText(item)}`);
  return entries.length ? `{ ${entries.join(", ")} }` : "{}";
}

function nestedText(path: readonly string[], value: string): string {
  return path.length === 0 ? value : `{ ${path[0]} = ${nestedText(path.slice(1), value)} }`;
}

function lineStart(text: string, offset: number) {
  return text.lastIndexOf("\n", offset - 1) + 1;
}

function lineEnd(text: string, offset: number) {
  const end = text.indexOf("\n", offset);
  return end < 0 ? text.length : end;
}

function indentAt(text: string, offset: number) {
  const start = lineStart(text, offset);
  return text.slice(start, offset).match(/^[ \t]*/)![0];
}

function describe(path: readonly string[]) {
  return path.join(".");
}

function insertEntry(
  text: string,
  container: { entries: Entry[]; open?: number; close?: number; headerEnd?: number },
  key: string,
  value: string,
): Change {
  const last = container.entries[container.entries.length - 1];
  if (container.headerEnd !== undefined) {
    if (last) {
      return { from: lineEnd(text, last.to), to: lineEnd(text, last.to), insert: `\n${indentAt(text, container.entries[0]!.from)}${key} = ${value}` };
    }
    const indent = indentAt(text, lineStart(text, container.headerEnd)) + "  ";
    const at = lineEnd(text, container.headerEnd);
    return { from: at, to: at, insert: `\n${indent}${key} = ${value}` };
  }
  const open = container.open!;
  const close = container.close!;
  if (!last) return { from: open, to: close + 1, insert: `{ ${key} = ${value} }` };
  const between = text.slice(last.to, close);
  const separator = between.match(/^\s*[,;]/)?.[0];
  const after = last.to + (separator?.length ?? 0);
  if (text.slice(after, close).includes("\n")) {
    const indent = indentAt(text, last.from);
    return { from: after, to: after, insert: `${separator ? "" : ","}\n${indent}${key} = ${value}${separator ? separator.trim() : ""}` };
  }
  return { from: last.to, to: last.to, insert: `, ${key} = ${value}` };
}

function removeEntry(text: string, entries: Entry[], index: number, topLevel: boolean): Change {
  const entry = entries[index]!;
  const start = lineStart(text, entry.from);
  const end = lineEnd(text, entry.to);
  const before = text.slice(start, entry.from);
  const rest = text.slice(entry.to, end);
  const restSeparator = rest.match(/^\s*[,;]?\s*/)![0];
  const comment = rest.slice(restSeparator.length);
  if (/^\s*$/.test(before) && !comment) {
    if (topLevel || entries.length > 1) {
      const removeTo = end < text.length ? end + 1 : end;
      const removeFrom = end < text.length ? start : Math.max(0, start - 1);
      return { from: removeFrom, to: removeTo, insert: "" };
    }
  }
  if (topLevel) return { from: entry.from, to: entry.to + (rest.match(/^\s*/)![0].length), insert: "" };
  const next = entries[index + 1];
  const separatorAfter = rest.match(/^\s*[,;]\s*/)?.[0];
  if (separatorAfter && next) return { from: entry.from, to: next.from, insert: "" };
  const previous = entries[index - 1];
  if (previous) return { from: previous.to, to: entry.to, insert: "" };
  return { from: entry.from, to: entry.to + (separatorAfter?.trimEnd().length ?? 0), insert: "" };
}

interface Located {
  entries: Entry[];
  topLevel: boolean;
  open?: number;
  close?: number;
  headerEnd?: number;
}

function planSet(document: SparkdownDocument, body: Body, op: Extract<SynthOperation, { kind: "set" }>): Change | string {
  const text = document.getText();
  let container: Located = { entries: body.entries, topLevel: true, headerEnd: body.headerEnd };
  for (let depth = 0; depth < op.path.length; depth++) {
    const key = op.path[depth]!;
    const entry = container.entries.find((candidate) => candidate.key === key);
    const remaining = op.path.slice(depth + 1);
    if (!entry) {
      const value = nestedText(remaining, valueText(op.value, op.step));
      return insertEntry(text, container, key, value);
    }
    if (remaining.length === 0) {
      if (entry.value.kind !== "literal") {
        return `${describe(op.path)} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;
      }
      const insert = valueText(op.value, op.step, entry.value.text);
      if (insert === entry.value.text) return { from: entry.valueFrom, to: entry.valueFrom, insert: "" };
      return { from: entry.valueFrom, to: entry.valueTo, insert };
    }
    if (entry.value.kind !== "table") {
      return `${describe(op.path.slice(0, depth + 1))} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;
    }
    container = { entries: entry.value.entries, topLevel: false, open: entry.value.open, close: entry.value.close };
  }
  return "Nothing to change.";
}

function planReset(document: SparkdownDocument, body: Body, path: readonly string[]): Change[] | string {
  const text = document.getText();
  if (path.length === 0) {
    return body.entries.map((_, index) => removeEntry(text, body.entries, index, true));
  }
  let entries = body.entries;
  const chain: { entries: Entry[]; index: number; topLevel: boolean }[] = [];
  for (let depth = 0; depth < path.length; depth++) {
    const index = entries.findIndex((candidate) => candidate.key === path[depth]);
    if (index < 0) return [];
    chain.push({ entries, index, topLevel: depth === 0 });
    const entry = entries[index]!;
    if (depth === path.length - 1) break;
    if (entry.value.kind !== "table") {
      return `${describe(path.slice(0, depth + 1))} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;
    }
    entries = entry.value.entries;
  }
  let level = chain.length - 1;
  while (level > 0 && chain[level]!.entries.length === 1) level -= 1;
  const { entries: siblings, index, topLevel } = chain[level]!;
  return [removeEntry(text, siblings, index, topLevel)];
}

export function planSynthEdits(
  document: SparkdownDocument,
  define: SyntaxNode,
  operations: readonly SynthOperation[],
): SynthEditResult {
  const body = readBody(document, define);
  const changes: Change[] = [];
  for (const op of operations) {
    const planned = op.kind === "set" ? planSet(document, body, op) : planReset(document, body, op.path);
    if (typeof planned === "string") return { refused: planned };
    for (const change of Array.isArray(planned) ? planned : [planned]) {
      if (change.from === change.to && !change.insert) continue;
      changes.push(change);
    }
  }
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Change[] = [];
  for (const change of changes) {
    const previous = merged[merged.length - 1];
    if (previous && change.from < previous.to) {
      if (change.to <= previous.to && !change.insert) continue;
      return { refused: "These changes overlap in the script." };
    }
    if (previous && previous.from === previous.to && change.from === change.to && change.from === previous.from) {
      previous.insert += change.insert;
      continue;
    }
    merged.push({ ...change });
  }
  return {
    edits: merged.map((change) => ({ range: document.range(change.from, change.to), newText: change.insert })),
  };
}

export interface SynthNumberField {
  name: string;
  line: number;
  path: string;
  range: Range;
  text: string;
  value: number;
  step: number;
  min: number;
  max: number;
}

function schemaRange(schema: unknown, path: string): [number, number, number] | undefined {
  let entry = schema;
  for (const key of path.split(".")) {
    if (entry == null || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    entry = (entry as Record<string, unknown>)[key];
  }
  if (!Array.isArray(entry) || entry.length < 3) return undefined;
  const [step, min, max] = entry;
  return typeof step === "number" && typeof min === "number" && typeof max === "number" ? [step, min, max] : undefined;
}

export function synthNumberFields(
  document: SparkdownDocument,
  tree: Tree,
  program: SparkProgram | undefined,
  schema: unknown,
): SynthNumberField[] {
  const fields: SynthNumberField[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "LuauDefine") continue;
    const line = document.positionAt(node.from).line;
    const declaration = asSynthDeclaration(defineDeclarationAt(document, tree, line), program);
    if (!declaration || declaration.range.start.line !== line) continue;
    for (const [path, source] of Object.entries(synthFieldSources(document, node))) {
      if (source.kind !== "literal" || typeof source.value !== "number") continue;
      const range = schemaRange(schema, path);
      if (!range) continue;
      const [step, min, max] = range;
      fields.push({
        name: declaration.name,
        line,
        path,
        range: source.range,
        text: document.getText(source.range),
        value: source.value,
        step,
        min,
        max,
      });
    }
  }
  return fields;
}
