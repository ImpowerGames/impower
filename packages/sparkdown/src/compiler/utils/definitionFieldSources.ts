import type { SyntaxNode, Tree } from "@lezer/common";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import {
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprTable,
  AstExprUnary,
  AstExprVarargs,
  TableItemKind,
  UnaryOp,
  type AstExpr,
} from "../typecheck/Ast";
import { readLuauExpressionAfter, readLuauTrivia } from "../typecheck/readLuauAst";
import type { Range } from "../types/SparkDiagnostic";
import { findWithin } from "./declarationOnly";
import { formatFieldNumber } from "./formatFieldNumber";
import { isLuauName } from "./luauName";
import { RESERVED } from "./luauReservedWords";
import { luauNumberText, quoteLuauString } from "./luauLiteralText";
import { readPropertyKey } from "./definitionDeclarationAt";
import { defineBody, defineMemberContent } from "./defineParts";

export type FieldValue = number | string | boolean;

export type FieldSetValue =
  | FieldValue
  | readonly FieldSetValue[]
  | { readonly [key: string]: FieldSetValue };

export interface FieldSource {
  kind: "literal" | "expression" | "table" | "list";
  range: Range;
  value?: FieldValue;
}

export type FieldSources = Record<string, FieldSource>;

export type FieldOperation =
  | { kind: "set"; path: readonly string[]; value: FieldSetValue; step?: number }
  | { kind: "insert"; path: readonly string[]; index: number; value: FieldSetValue }
  | { kind: "reset"; path: readonly string[] }
  | { kind: "move"; path: readonly string[]; from: number; to: number };

export interface DefinitionTextEdit {
  range: Range;
  newText: string;
}

export type DefinitionEditResult = { edits: DefinitionTextEdit[] } | { refused: string };

interface Entry {
  key: string;
  from: number;
  to: number;
  valueFrom: number;
  valueTo: number;
  value: Value;
}

type Value =
  | { kind: "literal"; value: FieldValue; text: string }
  | { kind: "expression" }
  | { kind: "table" | "list"; open: number; close: number; entries: Entry[] };

interface Body {
  define: SyntaxNode;
  headerEnd: number;
  end?: number;
  close?: number;
  entries: Entry[];
}

interface Change {
  from: number;
  to: number;
  insert: string;
}

const offsetOf = (document: SparkdownDocument, position: { line: number; column: number }) =>
  document.offsetAt({ line: position.line, character: position.column });

function literalOf(expr: AstExpr): FieldValue | undefined {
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
    if (expr.items.length && expr.items.every((item) => item.kind === TableItemKind.List)) {
      const last = expr.items[expr.items.length - 1]!.value;
      if (last instanceof AstExprCall || last instanceof AstExprVarargs) return { kind: "expression" };
      expr.items.forEach((item, index) => {
        const valueFrom = offsetOf(document, item.value.location.begin);
        const valueTo = offsetOf(document, item.value.location.end);
        entries.push({
          key: String(index),
          from: valueFrom,
          to: valueTo,
          valueFrom,
          valueTo,
          value: readValue(document, item.value, valueFrom, valueTo),
        });
      });
      return { kind: "list", open: from, close: to - 1, entries };
    }
    for (const item of expr.items) {
      if (item.kind === TableItemKind.List || !(item.key instanceof AstExprConstantString)) {
        return { kind: "expression" };
      }
      const valueFrom = offsetOf(document, item.value.location.begin);
      const valueTo = offsetOf(document, item.value.location.end);
      const keyStart = offsetOf(document, item.key.location.begin);
      const scanFrom = entries[entries.length - 1]?.to ?? from + 1;
      const keyFrom = item.kind === TableItemKind.General
        ? readLuauTrivia(document.getText(), scanFrom, keyStart).tokens.findLast((token) => token.text === "[")?.from ?? keyStart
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
  const text = document.read(from, to);
  if (literal === undefined || (expr instanceof AstExprUnary && !/^-\s*[\d.]/.test(text))) return { kind: "expression" };
  return { kind: "literal", value: literal, text };
}

function blockValue(document: SparkdownDocument, block: SyntaxNode): Value {
  const content = block.getChild("LuauDefineBlock_content");
  const children: SyntaxNode[] = [];
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (!BLOCK_TRIVIA.has(child.name) && !child.name.endsWith("Comment")) children.push(child);
  }
  if (children.length > 0 && children.every((child) => child.name !== "LuauPropertyDefinition")) {
    return listBlockValue(document, block, content!);
  }
  const entries: Entry[] = [];
  for (const child of children) {
    const entry = child.name === "LuauPropertyDefinition" ? propertyEntry(document, child) : undefined;
    if (!entry) return { kind: "expression" };
    entries.push(entry);
  }
  return { kind: "table", open: block.from, close: block.to - 1, entries };
}

function listBlockValue(document: SparkdownDocument, block: SyntaxNode, content: SyntaxNode): Value {
  const items: { from: number; to: number; block?: SyntaxNode }[] = [];
  let open = false;
  for (let child = content.firstChild; child; child = child.nextSibling) {
    if (LIST_ITEM_BREAKS.has(child.name)) {
      open = false;
    } else if (child.name === "LuauDefineBlock") {
      open = false;
      items.push({ from: child.from, to: child.to, block: child });
    } else if (!child.name.endsWith("Comment") && !BLOCK_TRIVIA.has(child.name)) {
      if (open) items[items.length - 1]!.to = child.to;
      else items.push({ from: child.from, to: child.to });
      open = true;
    }
  }
  const text = document.getText();
  const entries: Entry[] = [];
  for (const [index, item] of items.entries()) {
    let value: Value;
    if (item.block) {
      value = blockValue(document, item.block);
    } else {
      const { expr, errors } = readLuauExpressionAfter(item.from, text, item.to);
      if (errors.length) return { kind: "expression" };
      if (index === items.length - 1 && (expr instanceof AstExprCall || expr instanceof AstExprVarargs)) {
        return { kind: "expression" };
      }
      value = readValue(document, expr, item.from, item.to);
    }
    entries.push({ key: String(index), from: item.from, to: item.to, valueFrom: item.from, valueTo: item.to, value });
  }
  return { kind: "list", open: block.from, close: block.to - 1, entries };
}

const BLOCK_TRIVIA = new Set([
  "Newline",
  "ExtraWhitespace",
  "Whitespace",
  "OptionalWhitespace",
  "RequiredWhitespace",
  "LuauCommaSeparator",
  "LuauSemicolonSeparator",
]);

const LIST_ITEM_BREAKS = new Set(["Newline", "LuauCommaSeparator", "LuauSemicolonSeparator"]);

function propertyEntry(document: SparkdownDocument, property: SyntaxNode): Entry | undefined {
  const key = readPropertyKey(document, property);
  const blockAssignment = property.getChild("LuauPropertyDefinition_content")?.getChild("LuauDefineBlockAssignment");
  if (blockAssignment) {
    const block = blockAssignment.getChild("LuauDefineBlockAssignment_content")?.getChild("LuauDefineBlock");
    if (!key || !block) return undefined;
    const begin = property.getChild("LuauPropertyDefinition_begin");
    return {
      key,
      from: begin ? begin.to : property.from,
      to: block.to,
      valueFrom: block.from,
      valueTo: block.to,
      value: blockValue(document, block),
    };
  }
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
  const braceBody = defineBody(define);
  const header = braceBody ? braceBody.getChild("LuauDefineBody_begin") : define.getChild("LuauDefine_begin");
  const content = defineMemberContent(define);
  const entries: Entry[] = [];
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name !== "LuauPropertyDefinition") continue;
    const entry = propertyEntry(document, child);
    if (entry) entries.push(entry);
  }
  const closing = braceBody ? braceBody.getChild("LuauDefineBody_end") : define.getChild("LuauDefine_end");
  const end = braceBody
    ? (closing && closing.to > closing.from ? closing.from : undefined)
    : (closing ? findWithin(closing, "LuauEndKeyword")?.from : undefined);
  return { define, headerEnd: header?.to ?? define.from, end, close: braceBody ? end : undefined, entries };
}

function collect(document: SparkdownDocument, entries: Entry[], prefix: string, into: FieldSources) {
  for (const entry of entries) {
    const path = prefix ? `${prefix}.${entry.key}` : entry.key;
    const range = document.range(entry.valueFrom, entry.valueTo);
    for (const shadowed of Object.keys(into)) {
      if (shadowed.startsWith(`${path}.`)) delete into[shadowed];
    }
    if (entry.value.kind === "table" || entry.value.kind === "list") {
      into[path] = { kind: entry.value.kind, range };
      collect(document, entry.value.entries, path, into);
    } else if (entry.value.kind === "literal") {
      into[path] = { kind: "literal", range, value: entry.value.value };
    } else {
      into[path] = { kind: "expression", range };
    }
  }
}

export function definitionFieldSources(document: SparkdownDocument, define: SyntaxNode): FieldSources {
  const sources: FieldSources = {};
  collect(document, readBody(document, define).entries, "", sources);
  return sources;
}

function valueText(value: FieldSetValue, step?: number, previous?: string): string {
  if (typeof value === "number") return formatFieldNumber(value, step, previous);
  return writtenText(value);
}

function writtenText(value: FieldSetValue): string {
  if (typeof value === "number") return luauNumberText(value);
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return quoteLuauString(value);
  const entries = isList(value)
    ? value.map(writtenText)
    : Object.entries(value).map(([key, item]) => `${keyText(key)} = ${writtenText(item)}`);
  return entries.length ? `{ ${entries.join(", ")} }` : "{}";
}

const multilineText = (items: readonly FieldSetValue[], indent: string) =>
  `{\n${items.map((item) => `${indent}  ${writtenText(item)}`).join(",\n")}\n${indent}}`;

const isRecord = (value: FieldSetValue): value is { readonly [key: string]: FieldSetValue } =>
  typeof value === "object" && !isList(value);

function holdsRecords(value: FieldSetValue): boolean {
  if (isList(value)) return value.filter(isRecord).length > 1;
  return isRecord(value) && Object.values(value).some(holdsRecords);
}

function blockText(value: FieldSetValue, indent: string): string {
  if (isList(value)) return holdsRecords(value) ? multilineText(value, indent) : writtenText(value);
  if (!isRecord(value) || !holdsRecords(value)) return writtenText(value);
  const inner = `${indent}  `;
  const entries = Object.entries(value).map(([key, item]) => `${inner}${keyText(key)} = ${blockText(item, inner)}`);
  return `{\n${entries.join(",\n")}\n${indent}}`;
}

const keyText = (key: string) =>
  isLuauName(key) && !RESERVED.has(key) ? key : `[${quoteLuauString(key)}]`;

const isList = (value: FieldSetValue): value is readonly FieldSetValue[] => Array.isArray(value);

const isContainer = (value: Value): value is Extract<Value, { entries: Entry[] }> =>
  value.kind === "table" || value.kind === "list";

function firstExpression(entries: Entry[]): { path: string[]; entry: Entry } | undefined {
  for (const entry of entries) {
    if (entry.value.kind === "expression") return { path: [entry.key], entry };
    if (!isContainer(entry.value)) continue;
    const nested = firstExpression(entry.value.entries);
    if (nested) return { path: [entry.key, ...nested.path], entry: nested.entry };
  }
  return undefined;
}

const calculated = (document: SparkdownDocument, path: readonly string[], entry: Entry) =>
  `${describe(path)} is calculated on line ${document.positionAt(entry.valueFrom).line + 1}. Edit it in the script.`;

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
  key: string | undefined,
  value: string,
): Change[] {
  const written = key === undefined ? value : `${key} = ${value}`;
  const last = container.entries[container.entries.length - 1];
  const body = container.body;
  if (body) {
    const indent = propertyIndent(text, body);
    const anchor = last ? last.to : body.headerEnd;
    const after = afterTrailingComments(text, anchor, body.end ?? text.length);
    const eol = lineEnd(text, after);
    if (body.end !== undefined && body.end >= after && body.end < eol) {
      return [
        { from: after, to: after, insert: `\n${indent}${written}` },
        { from: after, to: body.end, insert: `\n${indentAt(text, body.define.from)}` },
      ];
    }
    return [{ from: eol, to: eol, insert: `\n${indent}${written}` }];
  }
  const open = container.open!;
  const close = container.close!;
  if (!last) {
    if (/^\s*$/.test(text.slice(open + 1, close))) return [{ from: open, to: close + 1, insert: `{ ${written} }` }];
    return [{ from: open + 1, to: open + 1, insert: ` ${written}` }];
  }
  const separator = separatorAfter(text, last.to, close);
  const afterSeparator = separator === undefined ? last.to : separator + 1;
  if (!text.slice(afterSeparator, close).includes("\n")) {
    if (separator !== undefined) {
      const after = afterTrailingComments(text, afterSeparator, close);
      return [{ from: after, to: after, insert: ` ${written}${text[separator]}` }];
    }
    const end = afterTrailingComments(text, last.to, close);
    return [{ from: end, to: end, insert: `, ${written}` }];
  }
  const at = Math.min(lineEnd(text, afterTrailingComments(text, afterSeparator, close)), close);
  const item = { from: at, to: at, insert: `\n${indentAt(text, last.from)}${written}${separator === undefined ? "" : text[separator]}` };
  return separator === undefined ? [{ from: last.to, to: last.to, insert: "," }, item] : [item];
}

function insertItem(text: string, list: Located, index: number, value: string): Change[] {
  const before = list.entries[index];
  if (!before) return insertEntry(text, list, undefined, value);
  const previous = list.entries[index - 1];
  const separator = separatorAfter(text, before.to, list.entries[index + 1]?.from ?? list.close!) ??
    (previous ? separatorAfter(text, previous.to, before.from) : undefined);
  const mark = separator === undefined ? "," : text[separator];
  const at = leadingCommentsStart(text, previous ? previous.to : list.open! + 1, before.from);
  const line = lineStart(text, at);
  if (!/^[ \t]*$/.test(text.slice(line, at))) return [{ from: at, to: at, insert: `${value}${mark} ` }];
  return [{ from: line, to: line, insert: `${indentAt(text, at)}${value}${mark}\n` }];
}

function leadingCommentsStart(text: string, from: number, entryFrom: number) {
  let start = entryFrom;
  const comments = commentsIn(text, from, entryFrom);
  for (let index = comments.length - 1; index >= 0; index--) {
    const comment = comments[index]!;
    const gap = text.slice(comment.to, start);
    if (!/^[ \t]*(\r?\n[ \t]*)?$/.test(gap)) break;
    if (gap.includes("\n") && !/^[ \t]*$/.test(text.slice(lineStart(text, comment.from), comment.from))) break;
    start = comment.from;
  }
  return start;
}

const commentsIn = (text: string, from: number, to: number) => readLuauTrivia(text, from, to).comments;

function separatorAfter(text: string, from: number, limit: number): number | undefined {
  const first = readLuauTrivia(text, from, limit).tokens[0];
  return first && (first.text === "," || first.text === ";") ? first.from : undefined;
}

function afterTrailingComments(text: string, from: number, limit: number) {
  const comments = commentsIn(text, from, limit);
  let end = from;
  for (;;) {
    let at = end;
    while (at < limit && (text[at] === " " || text[at] === "\t")) at += 1;
    const comment = comments.find((candidate) => candidate.from === at);
    if (!comment) return end;
    end = comment.to;
  }
}

function removeEntry(text: string, entries: Entry[], index: number, close?: number, keepPreviousSeparator = false): Change[] {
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
    const offLineSeparator: Change[] = separator !== undefined && !separatorOnLine
      ? [{ from: separator, to: separator + 1, insert: "" }]
      : [];
    return end < text.length
      ? [{ from: start, to: end + 1, insert: replacement }, ...offLineSeparator]
      : [{ from: Math.max(0, start - 1), to: end, insert: replacement ? `\n${replacement.trimEnd()}` : "" }, ...offLineSeparator];
  }
  const keptText = kept
    .map((comment) => text.slice(comment.from, comment.to) + (comment.line ? `\n${indentAt(text, entry.from)}` : " "))
    .join("");
  const spaces = (from: number) => from + text.slice(from).match(/^[ \t]*/)![0].length;
  if (topLevel) return [{ from: entry.from, to: spaces(entry.to), insert: keptText }];
  if (separator !== undefined) {
    if (/^[ \t]*$/.test(text.slice(entry.to, separator))) {
      return [{ from: entry.from, to: spaces(separator + 1), insert: keptText }];
    }
    return [{ from: entry.from, to: entry.to, insert: keptText }, { from: separator, to: separator + 1, insert: "" }];
  }
  if (keepPreviousSeparator) return [{ from: entry.from, to: spaces(entry.to), insert: keptText }];
  const previous = entries[index - 1];
  const after = spaces(entry.to);
  const commentFollows = commentsIn(text, after, end).some((comment) => comment.from === after);
  if (!previous) return [{ from: entry.from, to: commentFollows ? after : entry.to, insert: keptText }];
  const previousSeparator = separatorAfter(text, previous.to, entry.from);
  const changes: Change[] = previousSeparator === undefined
    ? []
    : [{ from: previousSeparator, to: previousSeparator + 1, insert: "" }];
  const leading = before.match(/[ \t]*$/)![0].length;
  changes.push(startsLine && commentFollows
    ? { from: entry.from, to: after, insert: keptText }
    : { from: startsLine ? start : entry.from - leading, to: entry.to, insert: keptText });
  return changes;
}

interface Located {
  entries: Entry[];
  open?: number;
  close?: number;
  body?: Body;
  list?: boolean;
}

const lastIndexOfKey = (entries: Entry[], key: string) => {
  for (let index = entries.length - 1; index >= 0; index--) {
    if (entries[index]!.key === key) return index;
  }
  return -1;
};

function planSet(document: SparkdownDocument, body: Body, op: Extract<FieldOperation, { kind: "set" }>): Change[] | string {
  const text = document.getText();
  let container: Located = { entries: body.entries, body };
  for (let depth = 0; depth < op.path.length; depth++) {
    const key = op.path[depth]!;
    const entry = container.entries[lastIndexOfKey(container.entries, key)];
    const remaining = op.path.slice(depth + 1);
    if (!entry) {
      if (container.list) return `${describe(op.path.slice(0, depth))} has no record ${Number(key) + 1}.`;
      const last = container.entries[container.entries.length - 1];
      const blockIndent = container.body ? propertyIndent(text, container.body)
        : last && text.slice(container.open!, container.close).includes("\n") ? indentAt(text, last.from) : undefined;
      const value = blockIndent !== undefined && remaining.length === 0 && holdsRecords(op.value)
        ? blockText(op.value, blockIndent)
        : nestedText(remaining, valueText(op.value, op.step));
      return insertEntry(text, container, key, value);
    }
    if (remaining.length === 0) {
      if (isList(op.value) && isContainer(entry.value) && (entry.value.kind === "list" || !entry.value.entries.length)) {
        const expression = op.value.length ? firstExpression(entry.value.entries) : undefined;
        if (expression) return calculated(document, [...op.path, ...expression.path], expression.entry);
        const current = document.read(entry.valueFrom, entry.valueTo);
        const indent = indentAt(text, entry.from);
        const notes = commentsIn(text, entry.value.open + 1, entry.value.close).map(({ from, to }) => `${indent}  ${text.slice(from, to)}`);
        const items = op.value;
        const insert = notes.length
          ? `{\n${[...items.map((item, index) => `${indent}  ${writtenText(item)}${index < items.length - 1 ? "," : ""}`), ...notes].join("\n")}\n${indent}}`
          : current.includes("\n") && items.length
          ? multilineText(items, indent)
          : writtenText(items);
        return insert === current ? [] : [{ from: entry.valueFrom, to: entry.valueTo, insert }];
      }
      if (entry.value.kind !== "literal") return calculated(document, op.path, entry);
      const insert = valueText(op.value, op.step, entry.value.text);
      if (insert === entry.value.text) return [];
      return [{ from: entry.valueFrom, to: entry.valueTo, insert }];
    }
    if (!isContainer(entry.value)) return calculated(document, op.path.slice(0, depth + 1), entry);
    container = {
      entries: entry.value.entries,
      open: entry.value.open,
      close: entry.value.close,
      list: entry.value.kind === "list",
    };
  }
  return "Nothing to change.";
}

function planInsert(document: SparkdownDocument, body: Body, op: Extract<FieldOperation, { kind: "insert" }>, noun: string): Change[] | string {
  let entries = body.entries;
  let found: Entry | undefined;
  for (let depth = 0; depth < op.path.length; depth++) {
    found = entries[lastIndexOfKey(entries, op.path[depth]!)];
    if (!found) return `${describe(op.path)} is not written in this ${noun}.`;
    if (!isContainer(found.value)) return calculated(document, op.path.slice(0, depth + 1), found);
    entries = found.value.entries;
  }
  const list = found?.value;
  if (!list || !isContainer(list) || (list.kind === "table" && list.entries.length)) {
    return `${describe(op.path)} is not a list.`;
  }
  const index = Math.max(0, Math.min(list.entries.length, op.index));
  return insertItem(document.getText(), { entries: list.entries, open: list.open, close: list.close, list: true }, index, valueText(op.value));
}

function planMove(document: SparkdownDocument, body: Body, op: Extract<FieldOperation, { kind: "move" }>, noun: string): Change[] | string {
  const text = document.getText();
  let entries = body.entries;
  let found: Entry | undefined;
  for (let depth = 0; depth < op.path.length; depth++) {
    found = entries[lastIndexOfKey(entries, op.path[depth]!)];
    if (!found) return `${describe(op.path)} is not written in this ${noun}.`;
    if (!isContainer(found.value)) return calculated(document, op.path.slice(0, depth + 1), found);
    entries = found.value.entries;
  }
  const list = found?.value;
  if (!list || !isContainer(list) || list.kind !== "list") return `${describe(op.path)} is not a list.`;
  const items = list.entries;
  const outside = [op.from, op.to].find((index) => !Number.isInteger(index) || index < 0 || index >= items.length);
  if (outside !== undefined) return `${describe(op.path)} has no record ${outside + 1}.`;
  if (op.from === op.to) return [];
  const order = items.map((_, index) => index);
  order.splice(op.to, 0, ...order.splice(op.from, 1));
  const low = Math.min(op.from, op.to);
  const high = Math.max(op.from, op.to);
  const slots = items.map((item, index) => {
    const limit = items[index + 1]?.from ?? list.close;
    const separator = separatorAfter(text, item.to, limit);
    const from = separator === undefined ? item.to : separator + 1;
    const to = afterTrailingComments(text, from, limit);
    const eol = lineEnd(text, to);
    const endsLine = eol < limit && /^[ \t\r]*$/.test(text.slice(to, eol));
    return { from, to, endsLine, comment: text.slice(from, to) };
  });
  const carryComments = slots.slice(low, high + 1).every((slot) => slot.endsLine);
  const changes: Change[] = [];
  for (let index = low; index <= high; index++) {
    const source = order[index]!;
    if (source === index) continue;
    const item = items[index]!;
    changes.push({ from: item.from, to: item.to, insert: text.slice(items[source]!.from, items[source]!.to) });
    if (carryComments && slots[source]!.comment !== slots[index]!.comment) {
      changes.push({ from: slots[index]!.from, to: slots[index]!.to, insert: slots[source]!.comment });
    }
  }
  return changes;
}

function planReset(document: SparkdownDocument, body: Body, path: readonly string[]): Change[] | string {
  const text = document.getText();
  if (path.length === 0) {
    const close = body.close;
    if (close === undefined) return body.entries.flatMap((_, index) => removeEntry(text, body.entries, index));
    return body.entries.flatMap((_, index) => removeEntry(text, body.entries, index, close, true));
  }
  let entries = body.entries;
  let close: number | undefined = body.close;
  let list = false;
  const chain: { entries: Entry[]; key: string; close?: number; list: boolean }[] = [];
  for (let depth = 0; depth < path.length; depth++) {
    const key = path[depth]!;
    const index = lastIndexOfKey(entries, key);
    if (index < 0) return [];
    chain.push({ entries, key, close, list });
    const entry = entries[index]!;
    if (depth === path.length - 1) break;
    if (!isContainer(entry.value)) return calculated(document, path.slice(0, depth + 1), entry);
    entries = entry.value.entries;
    close = entry.value.close;
    list = entry.value.kind === "list";
  }
  let level = chain.length - 1;
  while (level > 0 && chain[level]!.entries.every((entry) => entry.key === chain[level]!.key)) {
    const parent = chain[level - 1]!;
    if (parent.list) break;
    if (level === 1 && parent.entries.filter((entry) => entry.key === parent.key).length > 1) break;
    const table = parent.entries[lastIndexOfKey(parent.entries, parent.key)]!.value;
    if (!isContainer(table)) break;
    const inside = chain[level]!.entries;
    const between = commentsIn(text, table.open + 1, table.close)
      .some((comment) => inside.every((entry) => comment.to <= entry.from || comment.from >= entry.to));
    if (between && table.kind !== "list") break;
    level -= 1;
  }
  const { entries: siblings, key, close: scope } = chain[level]!;
  const parent = chain[level - 1];
  if (parent?.list && siblings.every((entry) => entry.key === key)) {
    const record = parent.entries[lastIndexOfKey(parent.entries, parent.key)]!.value;
    if (isContainer(record) && !commentsIn(text, record.open + 1, record.close).length) {
      return [{ from: record.open, to: record.close + 1, insert: "{}" }];
    }
  }
  return siblings.flatMap((entry, index) => (entry.key === key ? removeEntry(text, siblings, index, scope) : []));
}


function planOne(document: SparkdownDocument, define: SyntaxNode, op: FieldOperation, noun: string): Change[] | string {
  const body = readBody(document, define);
  const planned = op.kind === "set" ? planSet(document, body, op)
    : op.kind === "insert" ? planInsert(document, body, op, noun)
    : op.kind === "move" ? planMove(document, body, op, noun)
    : planReset(document, body, op.path);
  if (typeof planned === "string") return planned;
  const changes = (Array.isArray(planned) ? planned : [planned])
    .filter((change) => change.from !== change.to || change.insert)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Change[] = [];
  for (const change of changes) {
    const previous = merged[merged.length - 1];
    if (previous && previous.from === change.from && previous.to === change.to && previous.insert === change.insert) continue;
    if (previous && previous.from === previous.to && change.from === previous.from && change.to > change.from) {
      previous.to = change.to;
      previous.insert += change.insert;
      continue;
    }
    if (previous && !change.insert && !previous.insert && previous.from < previous.to && change.from <= previous.to) {
      previous.to = Math.max(previous.to, change.to);
      continue;
    }
    if (previous && change.from < previous.to) {
      if (change.to <= previous.to && !change.insert) continue;
      return "These changes overlap in the script.";
    }
    if (previous && previous.from === previous.to && change.from === change.to && change.from === previous.from) {
      previous.insert += change.insert;
      continue;
    }
    merged.push({ ...change });
  }
  return merged;
}

const applyChanges = (text: string, changes: readonly Change[]) =>
  [...changes].reverse().reduce((out, { from, to, insert }) => out.slice(0, from) + insert + out.slice(to), text);

const SCRATCH_URI = "scratch:///definition.sd";

let scratch: { registry: SparkdownDocumentRegistry; version: number } | undefined;

function scratchDefine(text: string) {
  scratch ??= { registry: new SparkdownDocumentRegistry(), version: 0 };
  const { registry } = scratch;
  scratch.version += 1;
  registry.set({ textDocument: { uri: SCRATCH_URI, text, version: scratch.version, languageId: "sparkdown" } });
  const document = registry.get(SCRATCH_URI);
  const tree = registry.tree(SCRATCH_URI);
  const define = document && tree ? defineNodeAt(tree, document, 0) : undefined;
  return document && define ? { document, define } : undefined;
}

const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function lineHunks(before: string, after: string): Change[] {
  const all = linesOf(before);
  const next = linesOf(after);
  let head = 0;
  while (head < all.length && head < next.length && all[head] === next[head]) head += 1;
  let tail = 0;
  while (tail < all.length - head && tail < next.length - head && all[all.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  const skipped = all.slice(0, head).join("").length;
  const a = all.slice(head, all.length - tail);
  const b = next.slice(head, next.length - tail);
  const common: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const hunks: Change[] = [];
  let offset = skipped;
  let open: Change | undefined;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = undefined;
      offset += a[i]!.length;
      i += 1;
      j += 1;
      continue;
    }
    if (!open) {
      open = { from: offset, to: offset, insert: "" };
      hunks.push(open);
    }
    if (j < b.length && (i >= a.length || common[i]![j + 1]! >= common[i + 1]![j]!)) {
      open.insert += b[j]!;
      j += 1;
    } else {
      offset += a[i]!.length;
      open.to = offset;
      i += 1;
    }
  }
  return hunks.map((hunk) => {
    const removed = before.slice(hunk.from, hunk.to);
    let head = 0;
    while (head < removed.length && head < hunk.insert.length && removed[head] === hunk.insert[head]) head += 1;
    let tail = 0;
    while (tail < removed.length - head && tail < hunk.insert.length - head &&
      removed[removed.length - 1 - tail] === hunk.insert[hunk.insert.length - 1 - tail]) tail += 1;
    return { from: hunk.from + head, to: hunk.to - tail, insert: hunk.insert.slice(head, hunk.insert.length - tail) };
  });
}

export function planDefinitionEdits(
  document: SparkdownDocument,
  define: SyntaxNode,
  operations: readonly FieldOperation[],
  noun: string,
): DefinitionEditResult {
  const toEdits = (changes: readonly Change[], base = 0) =>
    ({ edits: changes.map((change) => ({ range: document.range(base + change.from, base + change.to), newText: change.insert })) });
  if (operations.length < 2) {
    const planned = operations[0] ? planOne(document, define, operations[0], noun) : [];
    return typeof planned === "string" ? { refused: planned } : toEdits(planned);
  }
  const start = lineStart(document.getText(), define.from);
  const before = document.read(start, define.to);
  let text = before;
  for (const op of operations) {
    const step = scratchDefine(text);
    if (!step) return { refused: `These changes cannot be written to this ${noun} together.` };
    const changes = planOne(step.document, step.define, op, noun);
    if (typeof changes === "string") {
      const original = planOne(document, define, op, noun);
      return { refused: typeof original === "string" ? original : changes };
    }
    text = applyChanges(text, changes);
  }
  return toEdits(lineHunks(before, text), start);
}
