import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode, Tree } from "@lezer/common";
import { configDefineKind, defineBody, type ConfigDefineKind } from "../../syntax/defineSyntax";
import {
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprError,
  AstExprGlobal,
  AstExprLocal,
  AstExprSparkdownInterpString,
  type AstExpr,
} from "../../typecheck/Ast";
import { luauPositionOffset, readLuauExpressionAfter } from "../../typecheck/readLuauAst";
import type { LowerContext } from "../context";
import {
  readConfigDefineBody,
  readConfigDefineFields,
  type ConfigDefineBody,
  type ConfigDefineReport,
} from "./configDefineBody";
import type { ConfigField, ConfigValue } from "./configDefineEval";
import type { SourceSpan } from "./structSource";

export type { ConfigField, ConfigValue };

export interface ConfigDefineReading extends ConfigDefineBody {
  kind: ConfigDefineKind;
}

type Read = (from: number, to: number) => string;

const documentContext = (text: string): LowerContext => {
  let starts: number[] | undefined;
  const lineStarts = () => {
    if (!starts) {
      starts = [0];
      // value-level: document text, mapping AST line positions to offsets
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    }
    return starts;
  };
  const lineNumber = (pos: number) => {
    const lines = lineStarts();
    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lines[mid]! <= pos) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  return {
    read: (from, to) => text.slice(from, to),
    documentText: () => text,
    lineNumber,
    characterNumber: (pos) => pos - lineStarts()[lineNumber(pos)]!,
  };
};

interface TreeReadings {
  context: LowerContext;
  readings: Map<number, ConfigDefineReading>;
  tree: Tree | undefined;
}

const treeReadings = new WeakMap<Tree, TreeReadings>();

function readingsOf(define: SyntaxNodeLike, read: Read): TreeReadings {
  let top = define;
  while (top.parent) top = top.parent;
  const { tree } = top as Partial<SyntaxNode>;
  const known = tree ? treeReadings.get(tree) : undefined;
  if (known) return known;
  const created = {
    context: documentContext(read(0, top.to)),
    readings: new Map<number, ConfigDefineReading>(),
    tree: tree ?? undefined,
  };
  if (tree) treeReadings.set(tree, created);
  return created;
}

export function readConfigDefine(
  define: SyntaxNode,
  read: Read,
): (ConfigDefineReading & { report: ConfigDefineReport }) | null;
export function readConfigDefine(
  define: SyntaxNodeLike,
  read: Read,
): ConfigDefineReading | null;
export function readConfigDefine(
  define: SyntaxNodeLike,
  read: Read,
): ConfigDefineReading | null {
  if (define.name !== "LuauDefine") return null;
  const kind = configDefineKind(define, read);
  if (!kind) return null;
  const { context, readings, tree } = readingsOf(define, read);
  const known = readings.get(define.from);
  if (known) return known;
  const body = tree
    ? readConfigDefineBody(define as SyntaxNode, kind, context)
    : readConfigDefineFields(define, kind, context);
  const reading = { ...body, content: defineBody(define) ? body.content : null, kind };
  readings.set(define.from, reading);
  return reading;
}

export interface ConfigDefineContainer {
  form: "body" | "block" | "table";
  fields: ConfigField[];
  open: number;
  close: number;
}

export interface ConfigDefineValueAt {
  key: string;
  from: number;
  quote: '"' | "'" | null;
  closed: boolean;
  compound: boolean;
  to: number;
  typedFrom: number;
  restTo: number;
}

export interface ConfigDefineCursor {
  reading: ConfigDefineReading;
  path: string[];
  container: ConfigDefineContainer;
  entry: ConfigField | null;
  entryFrom: number;
  entryText: string;
  value: ConfigDefineValueAt | null;
}

const holds = (span: SourceSpan, offset: number) => span.from < offset && offset <= span.to;

// value-level: the text of a read value after the cursor
const WORD_AFTER = /^[\p{L}\p{N}_@.%-]*/u;

const entryKey = (field: ConfigField) => (field.kind === "item" ? "0" : field.key);

// value-level: the source text of a value the reader could not read
const MISSING_VALUE = /^[\s=]*$/;

const writtenValue = (field: ConfigField, read: Read) => {
  if (field.kind !== "field" || field.value.kind !== "scalar") return null;
  const { expr, span } = field.value;
  // value-level: the source text of a value the reader could not read
  return expr instanceof AstExprError && MISSING_VALUE.test(read(span.from, span.to))
    ? null
    : field.value;
};

function valueAt(field: ConfigField, offset: number, read: Read): ConfigDefineValueAt | null {
  if (field.kind === "item") {
    if (field.value.kind !== "scalar") return null;
    const first = read(field.value.span.from, field.value.span.from + 1);
    return first === '"' || first === "'" ? scalarAt("", field.value, offset, read) : null;
  }
  // value-level: the text between a read key and the cursor
  if (offset <= field.keySpan.to || !read(field.keySpan.to, offset).includes("=")) return null;
  const value = writtenValue(field, read);
  if (!value || offset < value.span.from) {
    return {
      key: field.key,
      from: offset,
      to: offset,
      quote: null,
      closed: false,
      compound: false,
      typedFrom: offset,
      restTo: offset,
    };
  }
  return scalarAt(field.key, value, offset, read);
}

const isSimpleValue = (expr: AstExpr): boolean =>
  expr instanceof AstExprConstantString ||
  expr instanceof AstExprSparkdownInterpString ||
  expr instanceof AstExprConstantNumber ||
  expr instanceof AstExprConstantBool ||
  expr instanceof AstExprConstantNil ||
  expr instanceof AstExprGlobal ||
  expr instanceof AstExprLocal;

function scalarAt(
  key: string,
  value: Extract<ConfigValue, { kind: "scalar" }>,
  offset: number,
  read: Read,
): ConfigDefineValueAt | null {
  const text = read(value.span.from, value.span.to);
  const first = text.charAt(0);
  const quote = first === '"' || first === "'" ? first : null;
  const closed =
    !!quote &&
    (value.expr instanceof AstExprConstantString ||
      value.expr instanceof AstExprSparkdownInterpString);
  if (quote && (offset <= value.span.from || (closed && offset >= value.span.to))) return null;
  const end = closed ? value.span.to - 1 : value.span.to;
  const typedFrom = Math.min(offset, quote ? value.span.from + 1 : value.span.from);
  // value-level: the text of a read value after the cursor
  const rest = offset < end ? WORD_AFTER.exec(read(offset, end))![0].length : 0;
  const compound = !isSimpleValue(value.expr);
  return {
    key,
    from: value.span.from,
    to: value.span.to,
    quote,
    closed,
    compound,
    typedFrom,
    restTo: offset + rest,
  };
}

// value-level: the text between a read key and the cursor
const EMPTY_VALUE_LINE = /^[ \t]*=[ \t]*\r?\n/;

const continuesPastEmptyValue = (field: ConfigField, offset: number, read: Read) =>
  field.kind !== "item" &&
  !(field.kind === "field" && field.value.kind === "table") &&
  // value-level: the text between a read key and the cursor
  EMPTY_VALUE_LINE.test(read(field.keySpan.to, offset));

// value-level: the source line holding the cursor
const LINE_FIELD = /^([ \t,;]*)([\p{L}\p{N}_-]+)([ \t]*=[ \t]*)/u;

function fieldOnLine(offset: number, close: number, read: Read): ConfigField | null {
  const before = read(Math.max(0, offset - 4096), offset);
  const lineStart = offset - (before.length - before.lastIndexOf("\n") - 1);
  const after = read(offset, Math.max(offset, close));
  // value-level: the source line holding the cursor
  const lineBreak = after.search(/\r?\n/);
  const lineEnd = offset + (lineBreak < 0 ? after.length : lineBreak);
  const line = read(lineStart, lineEnd);
  // value-level: the source line holding the cursor
  const match = LINE_FIELD.exec(line);
  if (!match) return null;
  const keyFrom = lineStart + match[1]!.length;
  if (offset < keyFrom) return null;
  const keySpan = { from: keyFrom, to: keyFrom + match[2]!.length };
  const valueFrom = keySpan.to + match[3]!.length;
  const text = read(valueFrom, lineEnd);
  const lineSpan = { from: keyFrom, to: lineEnd };
  if (!text.trim()) return { kind: "pending", key: match[2]!, keySpan, line: lineSpan };
  const { expr, errors } = readLuauExpressionAfter(0, text);
  const span = { from: valueFrom, to: valueFrom + luauPositionOffset(expr.location.end, text) };
  const value = { kind: "scalar" as const, expr, span, reported: errors.length > 0 };
  return { kind: "field", key: match[2]!, keySpan, line: { from: keyFrom, to: span.to }, value };
}

export function configDefineCursor(
  reading: ConfigDefineReading,
  offset: number,
  read: Read,
): ConfigDefineCursor | null {
  const content = reading.content;
  if (!content || offset < content.from || offset > content.to) return null;
  let container: ConfigDefineContainer = {
    form: "body",
    fields: reading.fields,
    open: content.from,
    close: content.to,
  };
  const path: string[] = [];
  for (;;) {
    const fields = container.fields;
    const bound = (index: number) => {
      const next = fields[index + 1];
      const nextFrom = next
        ? next.kind === "item"
          ? next.line.from
          : next.keySpan.from
        : Number.MAX_SAFE_INTEGER;
      const field = fields[index]!;
      const close = field.kind !== "pending" && field.value.kind === "table" ? field.value.close : 0;
      return Math.min(close, nextFrom, container.close);
    };
    const index = fields.findIndex(
      (field, at) =>
        field.kind !== "pending" &&
        field.value.kind === "table" &&
        field.value.open <= offset &&
        offset <= bound(at),
    );
    const inner = index >= 0 ? fields[index]! : null;
    if (!inner || inner.kind === "pending" || inner.value.kind !== "table") break;
    path.push(entryKey(inner));
    container = {
      form: inner.value.form,
      fields: inner.value.fields,
      open: inner.value.open,
      close: bound(index),
    };
  }
  const spanOf = (field: ConfigField): SourceSpan => {
    if (field.kind === "item") return field.line;
    const written =
      field.kind === "field" && field.value.kind !== "table" ? writtenValue(field, read) : null;
    if (
      field.kind === "field" &&
      (field.value.kind === "table" ||
        (written && !written.reported && !(written.expr instanceof AstExprError)))
    ) {
      return { from: field.keySpan.from, to: field.line.to };
    }
    let to = field.line.to;
    while (to < container.close) {
      const chunk = read(to, Math.min(to + 64, container.close));
      if (!chunk) break;
      // value-level: the text after a field that has no value yet
      const spaces = /^[ \t]*/.exec(chunk)![0].length;
      to += spaces;
      if (spaces < chunk.length) break;
    }
    return { from: field.keySpan.from, to };
  };
  const found = container.fields.find((field) => holds(spanOf(field), offset)) ?? null;
  const onLine =
    found && continuesPastEmptyValue(found, offset, read)
      ? fieldOnLine(offset, container.close, read)
      : undefined;
  const entry =
    onLine === undefined ? found : onLine && holds(spanOf(onLine), offset) ? onLine : null;
  let entryFrom = container.open;
  if (entry) {
    entryFrom = entry.kind === "item" ? entry.line.from : entry.keySpan.from;
  } else {
    for (const field of container.fields) {
      if (field.line.to < offset && field.line.to > entryFrom) entryFrom = field.line.to;
    }
    const between = read(entryFrom, offset);
    // value-level: the text between the last read entry and the cursor
    const lineStart = between.lastIndexOf("\n") + 1;
    const rest = between.slice(lineStart);
    // value-level: the text between the last read entry and the cursor
    entryFrom += lineStart + rest.length - rest.replace(/^[\s,;]*/, "").length;
  }
  return {
    reading,
    path,
    container,
    entry,
    entryFrom,
    entryText: read(entryFrom, offset),
    value: entry ? valueAt(entry, offset, read) : null,
  };
}

export interface ConfigDefineKeyAt {
  field: Exclude<ConfigField, { kind: "item" }>;
  from: number;
  to: number;
}

export function configDefineKeyAt(
  cursor: ConfigDefineCursor,
  offset: number,
  read: Read,
): ConfigDefineKeyAt | null {
  for (const field of cursor.container.fields) {
    if (field.kind === "item" || offset < field.keySpan.from || offset > field.keySpan.to) continue;
    // value-level: the source text of a read key
    const at = read(field.keySpan.from, field.keySpan.to).indexOf(field.key);
    if (at < 0) return null;
    const from = field.keySpan.from + at;
    const to = from + field.key.length;
    return offset >= from && offset <= to ? { field, from, to } : null;
  }
  return null;
}

export interface ConfigDefineFieldAt {
  path: string[];
  field: Extract<ConfigField, { kind: "field" }>;
}

export function configDefineFields(
  fields: ConfigField[],
  wanted: (key: string) => boolean,
  path: string[] = [],
): ConfigDefineFieldAt[] {
  const found: ConfigDefineFieldAt[] = [];
  for (const field of fields) {
    if (field.kind === "pending") continue;
    if (field.kind === "field" && wanted(field.key)) found.push({ path, field });
    if (field.value.kind === "table") {
      found.push(...configDefineFields(field.value.fields, wanted, [...path, entryKey(field)]));
    }
  }
  return found;
}
