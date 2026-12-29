import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { SyntaxNode, Tree } from "@lezer/common";
import { configKindOf } from "../../syntax/amendSyntax";
import { defineBody, type ConfigDefineKind } from "../../syntax/defineSyntax";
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
} from "../../typecheck/luau/Ast";
import { luauPositionOffset, readLuauExpressionAfter } from "../../typecheck/bridge/readLuauAst";
import { createLowerContextFromSource, type LowerContext } from "../context";
import {
  readConfigDefineBody,
  readConfigDefineFields,
  type ConfigDefineBody,
  type ConfigDefineReport,
  type DefineFields,
  readDefineFields,
} from "./configDefineBody";
import type { ConfigField, ConfigValue } from "./configDefineEval";
import type { SourceSpan } from "./structSource";

export type { ConfigField, ConfigValue, DefineFields };

export interface ConfigDefineReading extends ConfigDefineBody {
  kind: ConfigDefineKind;
}

type Read = (from: number, to: number) => string;

interface TreeReadings {
  context: LowerContext;
  readings: Map<number, ConfigDefineReading>;
  fields: Map<number, DefineFields>;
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
    context: createLowerContextFromSource(read(0, top.to)),
    readings: new Map<number, ConfigDefineReading>(),
    fields: new Map<number, DefineFields>(),
    tree: tree ?? undefined,
  };
  if (tree) treeReadings.set(tree, created);
  return created;
}

export const defineReadingContext = (define: SyntaxNodeLike, read: Read): LowerContext => readingsOf(define, read).context;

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
  const kind = configKindOf(define, read);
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

export function readDefine(define: SyntaxNodeLike, read: Read): DefineFields {
  const reading = readConfigDefine(define, read);
  if (reading) return reading;
  const { context, fields } = readingsOf(define, read);
  let known = fields.get(define.from);
  if (!known) {
    const body = readDefineFields(define, context);
    known = { ...body, content: defineBody(define) ? body.content : null };
    fields.set(define.from, known);
  }
  return known;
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

export interface ConfigDefineCursor<Reading extends DefineFields = ConfigDefineReading> {
  reading: Reading;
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

const ITEM_KEY = "0";

const entryKey = (field: ConfigField) => (field.kind === "item" ? ITEM_KEY : field.key);

// value-level: the source text of a value the reader could not read
const MISSING_VALUE = /^[\s=]*$/;

const isKeyed = (field: ConfigField): boolean => field.kind !== "item" || field.numberKey !== undefined;

// value-level: the source text of a value the reader could not read
const NO_VALUE_BEFORE_SEPARATOR = /^[,;]/;

const lacksValueAt = ({ expr, span }: Extract<ConfigValue, { kind: "scalar" }>, offset: number, read: Read): boolean =>
  // value-level: the source text of a value the reader could not read
  offset === span.from && expr instanceof AstExprError && NO_VALUE_BEFORE_SEPARATOR.test(read(span.from, span.to));

const writtenValue = (field: ConfigField, read: Read) => {
  if (field.kind === "pending" || !isKeyed(field) || field.value.kind !== "scalar") return null;
  const { expr, span } = field.value;
  // value-level: the source text of a value the reader could not read
  return expr instanceof AstExprError && MISSING_VALUE.test(read(span.from, span.to))
    ? null
    : field.value;
};

function valueAt(field: ConfigField, offset: number, read: Read): ConfigDefineValueAt | null {
  if (field.kind === "item" && !field.numberKey) {
    if (field.value.kind !== "scalar") return null;
    const first = read(field.value.span.from, field.value.span.from + 1);
    return first === '"' || first === "'" ? scalarAt("", field.value, offset, read) : null;
  }
  const key = entryKey(field);
  const keyTo = field.kind === "item" ? field.numberKey!.span.to : field.keySpan.to;
  const typeTo = field.kind === "item" ? undefined : field.typeTo;
  // value-level: the text between a read key and the cursor
  if (offset <= keyTo || !read(typeTo ?? keyTo, offset).includes("=")) return null;
  const value = writtenValue(field, read);
  return !value || offset < value.span.from || lacksValueAt(value, offset, read) ? emptyValueAt(key, offset) : scalarAt(key, value, offset, read);
}

const emptyValueAt = (key: string, offset: number): ConfigDefineValueAt => ({
  key,
  from: offset,
  to: offset,
  quote: null,
  closed: false,
  compound: false,
  typedFrom: offset,
  restTo: offset,
});

// value-level: the source text of an entry the reader could not read
const NUMBER_KEY_WITHOUT_VALUE = /^\[[ \t]*\d+[ \t]*\][ \t]*=[ \t]*$/;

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

// value-level: the text between the last read entry and the cursor
const BLOCK_COMMENT = /--\[(=*)\[[^]*?\]\1\]/g;

// value-level: the text between a read key and the cursor
const EMPTY_VALUE_LINE = /^[ \t]*=[ \t]*\r?\n/;

const continuesPastEmptyValue = (field: ConfigField, offset: number, read: Read) =>
  field.kind !== "item" &&
  !(field.kind === "field" && field.value.kind === "table") &&
  // value-level: the text between a read key and the cursor
  (EMPTY_VALUE_LINE.test(read(field.typeTo ?? field.keySpan.to, offset)) ||
    (field.kind === "field" && field.lineBelow !== undefined && offset >= field.lineBelow));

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

export function configDefineCursor<Reading extends DefineFields>(
  reading: Reading,
  offset: number,
  read: Read,
): ConfigDefineCursor<Reading> | null {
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
    if (!isKeyed(field)) return field.line;
    const from = field.kind === "item" ? field.line.from : field.keySpan.from;
    const written =
      field.kind !== "pending" && field.value.kind !== "table" ? writtenValue(field, read) : null;
    if (
      field.kind !== "pending" &&
      (field.value.kind === "table" ||
        (written && !written.reported && !(written.expr instanceof AstExprError)))
    ) {
      return { from, to: field.line.to };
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
    return { from, to };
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
    // value-level: the text between the last read entry and the cursor
    const between = read(entryFrom, offset).replace(BLOCK_COMMENT, (comment) => " ".repeat(comment.length));
    // value-level: the text between the last read entry and the cursor
    const lineStart = between.lastIndexOf("\n") + 1;
    const rest = between.slice(lineStart);
    // value-level: the text between the last read entry and the cursor
    entryFrom += lineStart + rest.length - rest.replace(/^[\s,;]*/, "").length;
  }
  const entryText = read(entryFrom, offset);
  const lacksValue = !entry && container.form === "block" && NUMBER_KEY_WITHOUT_VALUE.test(entryText);
  return {
    reading,
    path,
    container,
    entry,
    entryFrom,
    entryText,
    value: entry ? valueAt(entry, offset, read) : lacksValue ? emptyValueAt(ITEM_KEY, offset) : null,
  };
}

export interface ConfigDefineKeyAt {
  field: Exclude<ConfigField, { kind: "item" }>;
  from: number;
  to: number;
}

export function configDefineKeyAt(
  cursor: ConfigDefineCursor<DefineFields>,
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
