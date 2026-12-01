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
  end?: number;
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
      if (item.kind === TableItemKind.List || !(item.key instanceof AstExprConstantString)) {
        return { kind: "expression" };
      }
      const valueFrom = offsetOf(document, item.value.location.begin);
      const valueTo = offsetOf(document, item.value.location.end);
      const keyStart = offsetOf(document, item.key.location.begin);
      const keyFrom = item.kind === TableItemKind.General
        ? document.getText().lastIndexOf("[", keyStart)
        : keyStart;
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
  const closing = define.getChild("LuauDefine_end");
  const end = closing ? findWithin(closing, "LuauEndKeyword")?.from : undefined;
  return { define, headerEnd: header?.to ?? define.from, end, entries };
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

function propertyIndent(text: string, body: Body) {
  const first = body.entries[0];
  if (first && /^[ \t]*$/.test(text.slice(lineStart(text, first.from), first.from))) return indentAt(text, first.from);
  return indentAt(text, body.define.from) + "  ";
}

function insertEntry(
  text: string,
  container: Located,
  key: string,
  value: string,
): Change[] {
  const last = container.entries[container.entries.length - 1];
  const body = container.body;
  if (body) {
    const indent = propertyIndent(text, body);
    const anchor = last ? last.to : body.headerEnd;
    const eol = lineEnd(text, anchor);
    if (body.end !== undefined && body.end >= anchor && body.end < eol) {
      return [{ from: anchor, to: body.end, insert: `\n${indent}${key} = ${value}\n${indentAt(text, body.define.from)}` }];
    }
    return [{ from: eol, to: eol, insert: `\n${indent}${key} = ${value}` }];
  }
  const open = container.open!;
  const close = container.close!;
  if (!last) {
    if (/^\s*$/.test(text.slice(open + 1, close))) return [{ from: open, to: close + 1, insert: `{ ${key} = ${value} }` }];
    return [{ from: open + 1, to: open + 1, insert: ` ${key} = ${value}` }];
  }
  const separator = text.slice(last.to, close).match(/^[ \t]*[,;]/)?.[0];
  const after = last.to + (separator?.length ?? 0);
  if (!text.slice(after, close).includes("\n")) {
    return [{ from: last.to, to: last.to, insert: `, ${key} = ${value}` }];
  }
  const at = Math.min(lineEnd(text, after), close);
  const item = { from: at, to: at, insert: `\n${indentAt(text, last.from)}${key} = ${value}${separator ? separator.trim() : ""}` };
  return separator ? [item] : [{ from: last.to, to: last.to, insert: "," }, item];
}

interface Comment {
  from: number;
  to: number;
  line: boolean;
}

function longBracketLevel(text: string, at: number): number | undefined {
  if (text[at] !== "[") return undefined;
  let i = at + 1;
  while (text[i] === "=") i += 1;
  return text[i] === "[" ? i - at - 1 : undefined;
}

function longBracketEnd(text: string, at: number, level: number, limit: number) {
  const close = `]${"=".repeat(level)}]`;
  const end = text.indexOf(close, at + level + 2);
  return end < 0 || end + close.length > limit ? limit : end + close.length;
}

function commentsIn(text: string, from: number, to: number): Comment[] {
  const comments: Comment[] = [];
  let i = from;
  while (i < to) {
    const c = text[i]!;
    if (c === "\"" || c === "'" || c === "`") {
      i += 1;
      while (i < to && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
      i += 1;
      continue;
    }
    const level = longBracketLevel(text, i);
    if (level !== undefined) {
      i = longBracketEnd(text, i, level, to);
      continue;
    }
    if (c === "-" && text[i + 1] === "-") {
      const start = i;
      const blockLevel = longBracketLevel(text, i + 2);
      if (blockLevel !== undefined) {
        i = longBracketEnd(text, i + 2, blockLevel, to);
        comments.push({ from: start, to: i, line: false });
        continue;
      }
      const eol = text.indexOf("\n", i);
      i = eol < 0 || eol > to ? to : eol;
      comments.push({ from: start, to: i, line: true });
      continue;
    }
    i += 1;
  }
  return comments;
}

function separatorAfter(text: string, from: number, limit: number): number | undefined {
  const comments = commentsIn(text, from, limit);
  let i = from;
  while (i < limit) {
    const comment = comments.find((candidate) => candidate.from === i);
    if (comment) {
      i = comment.to;
      continue;
    }
    const c = text[i]!;
    if (c === "," || c === ";") return i;
    if (!/\s/.test(c)) return undefined;
    i += 1;
  }
  return undefined;
}

function removeEntry(text: string, entries: Entry[], index: number, close?: number): Change[] {
  const topLevel = close === undefined;
  const entry = entries[index]!;
  const next = entries[index + 1];
  const start = lineStart(text, entry.from);
  const end = lineEnd(text, entry.to);
  const before = text.slice(start, entry.from);
  const startsLine = /^[ \t]*$/.test(before);
  const kept = commentsIn(text, entry.from, entry.to);
  const separator = topLevel ? undefined : separatorAfter(text, entry.to, next ? next.from : close);
  const separatorOnLine = separator !== undefined && separator < end;
  const restOfLine = separatorOnLine
    ? text.slice(entry.to, separator) + text.slice(separator + 1, end)
    : text.slice(entry.to, end);
  if (startsLine && /^\s*$/.test(restOfLine)) {
    const indent = before;
    const replacement = kept.map(({ from, to }) => `${indent}${text.slice(from, to)}\n`).join("");
    return end < text.length
      ? [{ from: start, to: end + 1, insert: replacement }]
      : [{ from: Math.max(0, start - 1), to: end, insert: replacement ? `\n${replacement.trimEnd()}` : "" }];
  }
  const last = kept[kept.length - 1];
  const keptText = kept.map(({ from, to }) => text.slice(from, to)).join(" ") +
    (last?.line ? `\n${indentAt(text, entry.from)}` : "");
  const spaces = (from: number) => from + text.slice(from).match(/^[ \t]*/)![0].length;
  if (topLevel) return [{ from: entry.from, to: spaces(entry.to), insert: keptText }];
  if (separator !== undefined) {
    if (/^[ \t]*$/.test(text.slice(entry.to, separator))) {
      return [{ from: entry.from, to: spaces(separator + 1), insert: keptText }];
    }
    return [{ from: entry.from, to: entry.to, insert: keptText }, { from: separator, to: separator + 1, insert: "" }];
  }
  const previous = entries[index - 1];
  if (!previous) return [{ from: entry.from, to: entry.to, insert: keptText }];
  const previousSeparator = separatorAfter(text, previous.to, entry.from);
  const changes: Change[] = previousSeparator === undefined
    ? []
    : [{ from: previousSeparator, to: previousSeparator + 1, insert: "" }];
  const leading = before.match(/[ \t]*$/)![0].length;
  changes.push({ from: startsLine ? start : entry.from - leading, to: entry.to, insert: keptText });
  return changes;
}

interface Located {
  entries: Entry[];
  open?: number;
  close?: number;
  body?: Body;
}

const lastIndexOfKey = (entries: Entry[], key: string) => {
  for (let index = entries.length - 1; index >= 0; index--) {
    if (entries[index]!.key === key) return index;
  }
  return -1;
};

function planSet(document: SparkdownDocument, body: Body, op: Extract<SynthOperation, { kind: "set" }>): Change[] | string {
  const text = document.getText();
  let container: Located = { entries: body.entries, body };
  for (let depth = 0; depth < op.path.length; depth++) {
    const key = op.path[depth]!;
    const entry = container.entries[lastIndexOfKey(container.entries, key)];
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
      if (insert === entry.value.text) return [];
      return [{ from: entry.valueFrom, to: entry.valueTo, insert }];
    }
    if (entry.value.kind !== "table") {
      return `${describe(op.path.slice(0, depth + 1))} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;
    }
    container = { entries: entry.value.entries, open: entry.value.open, close: entry.value.close };
  }
  return "Nothing to change.";
}

function planReset(document: SparkdownDocument, body: Body, path: readonly string[]): Change[] | string {
  const text = document.getText();
  if (path.length === 0) {
    return body.entries.flatMap((_, index) => removeEntry(text, body.entries, index));
  }
  let entries = body.entries;
  let close: number | undefined;
  const chain: { entries: Entry[]; key: string; close?: number }[] = [];
  for (let depth = 0; depth < path.length; depth++) {
    const key = path[depth]!;
    const index = lastIndexOfKey(entries, key);
    if (index < 0) return [];
    chain.push({ entries, key, close });
    const entry = entries[index]!;
    if (depth === path.length - 1) break;
    if (entry.value.kind !== "table") {
      return `${describe(path.slice(0, depth + 1))} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;
    }
    entries = entry.value.entries;
    close = entry.value.close;
  }
  let level = chain.length - 1;
  while (level > 0 && chain[level]!.entries.every((entry) => entry.key === chain[level]!.key)) {
    const parent = chain[level - 1]!;
    const table = parent.entries[lastIndexOfKey(parent.entries, parent.key)]!.value;
    if (table.kind !== "table") break;
    const inside = chain[level]!.entries;
    const between = commentsIn(text, table.open + 1, table.close)
      .some((comment) => inside.every((entry) => comment.to <= entry.from || comment.from >= entry.to));
    if (between) break;
    level -= 1;
  }
  const { entries: siblings, key, close: scope } = chain[level]!;
  return siblings.flatMap((entry, index) => (entry.key === key ? removeEntry(text, siblings, index, scope) : []));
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
    if (previous && !change.insert && !previous.insert && previous.from < previous.to && change.from <= previous.to) {
      previous.to = Math.max(previous.to, change.to);
      continue;
    }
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
  calculated?: true;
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
      const calculated = source.kind === "expression";
      if (!calculated && (source.kind !== "literal" || typeof source.value !== "number")) continue;
      const range = schemaRange(schema, path);
      if (!range) continue;
      const [step, min, max] = range;
      fields.push({
        name: declaration.name,
        line,
        path,
        range: source.range,
        text: document.getText(source.range),
        value: typeof source.value === "number" ? source.value : Number.NaN,
        step,
        min,
        max,
        ...(calculated ? { calculated: true as const } : {}),
      });
    }
  }
  return fields;
}
