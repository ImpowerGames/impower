import { nodeNameSet } from "../../utils/nodeNameSet";
import { type SyntaxNode } from "@lezer/common";
import type { LowerContext } from "../context";
import { statementSource } from "../utils/statementSource";
import { structValueNode } from "../utils/structValueNode";
import {
  readStructBodyEntries,
  type StructEntry,
} from "../utils/structBodyEntries";
import { unescapeString } from "../utils/unescapeString";
import { ErrorType } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../classes/annotators/CompilationAnnotator";
import { structReference } from "../utils/structReference";
import { setStructField } from "../../../runtime/StructDefinition";
import { KEYFRAMES_MIXED_CODE } from "../../types/DiagnosticCode";


export interface SourceSpan {
  from: number;
  to: number;
}

export interface StructSource {
  line?: SourceSpan;
  position?: string;
  dropped?: { key: string; span: SourceSpan; position?: string; group?: true; item?: true }[];
  mixed?: { span: SourceSpan; headers: { key: string; span: SourceSpan }[]; reported?: true };
  keys: Map<string, SourceSpan>;
  values: Map<string, SourceSpan>;
  lines: Map<string, SourceSpan>;
  items: SourceSpan[];
  itemValues: (SourceSpan | null)[];
}

export interface TypedStructBodyOptions {
  literalKeys?: ReadonlySet<string>;
  literalListKeys?: ReadonlySet<string>;
  sources?: WeakMap<object, StructSource>;
}

export function newSource(line?: SourceSpan): StructSource {
  return {
    line,
    keys: new Map(),
    values: new Map(),
    lines: new Map(),
    items: [],
    itemValues: [],
  };
}

const KEY_TOKEN_NAMES = nodeNameSet([
  "BuiltinComponentName",
  "DeclarationScalarPropertyKey",
  "CustomComponentName",
  "PropertyName",
]);

const FIELD_VALUE_NAMES = nodeNameSet([
  "StringFieldValue",
  "NumericFieldValue",
  "BooleanFieldValue",
  "StylingValue",
  "UnquotedStringFieldValue",
]);

function firstDescendant(
  node: SyntaxNode,
  names: Set<string>,
): SyntaxNode | null {
  if (names.has(node.name)) return node;
  let c = node.firstChild;
  while (c) {
    const found = firstDescendant(c, names);
    if (found) return found;
    c = c.nextSibling;
  }
  return null;
}

function readNumber(text: string): unknown {
  const n = Number(text);
  return Number.isNaN(n) ? text : n;
}

function readTypedValue(
  field: SyntaxNode | null,
  ctx: LowerContext,
): unknown {
  if (!field) return "";
  const value = structValueNode(field);
  if (value.name === "NumericFieldValue") {
    return readNumber(ctx.read(value.from, value.to).trim());
  }
  if (value.name === "BooleanFieldValue") {
    return ctx.read(value.from, value.to).trim() === "true";
  }
  if (value.name === "StringFieldValue") {
    const inner = firstDescendant(value, PLAIN_STRING_CONTENT);
    if (inner) return unescapeString(ctx.read(inner.from, inner.to));
    return ctx.read(value.from, value.to).trim().replace(/^"|"$/g, "");
  }
  return structReference(value, ctx) ?? ctx.read(value.from, value.to).trim();
}

function readLiteralValue(
  field: SyntaxNode | null,
  ctx: LowerContext,
): string {
  if (!field) return "";
  const value = structValueNode(field);
  if (value.name === "StringFieldValue") {
    const inner = firstDescendant(value, PLAIN_STRING_CONTENT);
    if (inner) return unescapeString(ctx.read(inner.from, inner.to));
    return ctx.read(value.from, value.to).trim().replace(/^"|"$/g, "");
  }
  return ctx.read(value.from, value.to).trim();
}

const PLAIN_STRING_CONTENT = nodeNameSet(["PlainStringContent"]);

function headerKey(entry: StructEntry, ctx: LowerContext): string {
  return entry.key ? ctx.read(entry.key.from, entry.key.to).trim() : "";
}

function headerKeyNode(entry: StructEntry): SyntaxNode {
  return entry.key ?? entry.shape;
}

const KEYFRAME_SELECTOR = nodeNameSet(["LuauKeyframeSelector"]);

export const KEYFRAMES_KEY = "keyframes";

export function keyframesAsList(value: unknown): unknown {
  return value && typeof value === "object" && !Array.isArray(value)
    ? [value]
    : value;
}

function keyframeOffset(
  keyNode: SyntaxNode,
  key: string,
  ctx: LowerContext,
): number | null {
  const selector = firstDescendant(keyNode, KEYFRAME_SELECTOR);
  if (!selector || ctx.read(selector.from, selector.to) !== key) return null;
  if (key === "from") return 0;
  if (key === "to") return 1;
  return Number(key.slice(0, -1)) / 100;
}

export interface HeaderEntry {
  key: string;
  node: SourceSpan;
  keyNode: SourceSpan;
  offset: number | null;
  value: unknown;
}

function diagnose(
  sink: InkDiagnostic[] | undefined,
  ctx: LowerContext,
  node: SourceSpan,
  message: string,
  code?: string,
): void {
  if (!sink) return;
  sink.push({
    message,
    severity: ErrorType.Error,
    source: statementSource(node, ctx),
    ...(code ? { code } : {}),
  });
}

const writtenItem = (item: unknown): string => {
  if (typeof item === "string") return item;
  const typed = item as { $type?: unknown; $name?: unknown } | null;
  return typed && typeof typed.$type === "string" && typeof typed.$name === "string" ? `${typed.$type}.${typed.$name}` : "";
};

export const KEYFRAMES_MIXED_PROBLEM =
  "Keyframe positions and list entries cannot be mixed in one `keyframes { … }` block. Write every keyframe as a position (`(from) { … }`, `(40%) { … }`, `(to) { … }`) or every keyframe as a `{ … }` entry with an `offset`.";

export function keyframesFromPositionKeys(
  headers: HeaderEntry[],
  hasArrayItems: boolean,
  loose: { key: string; span: SourceSpan }[],
  value: unknown,
  ctx: LowerContext,
  sink: InkDiagnostic[] | undefined,
  sources?: WeakMap<object, StructSource>,
): unknown[] | null {
  if (headers.length === 0) return null;
  const positioned = headers.every((h) => h.offset != null);
  if (hasArrayItems) {
    if (positioned) diagnose(sink, ctx, headers[0]!.node, KEYFRAMES_MIXED_PROBLEM, KEYFRAMES_MIXED_CODE);
    const listSource = value && typeof value === "object" ? sources?.get(value) : undefined;
    if (listSource) {
      listSource.mixed = {
        span: headers[0]!.node,
        headers: headers.map((h) => ({ key: h.key, span: h.keyNode })),
        ...(positioned ? { reported: true as const } : {}),
      };
      if (loose.length) listSource.dropped = [...loose];
    }
    return null;
  }
  if (!positioned) return null;

  const seen = new Set<number>();
  const frames: {
    offset: number;
    frame: Record<string, unknown>;
    header: HeaderEntry;
  }[] = [];
  for (const h of headers) {
    const offset = h.offset!;
    if (offset < 0 || offset > 1) {
      diagnose(
        sink,
        ctx,
        h.node,
        `Keyframe position \`(${h.key})\` must be between 0% and 100%.`,
      );
    }
    if (seen.has(offset)) {
      diagnose(
        sink,
        ctx,
        h.node,
        `Duplicate keyframe position \`(${h.key})\`. Each position may appear once in a \`keyframes { … }\` block (\`(from)\` is 0% and \`(to)\` is 100%).`,
      );
    }
    seen.add(offset);
    const body = h.value;
    const props =
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    frames.push({ offset, frame: { ...props, offset }, header: h });
  }

  frames.sort((a, b) => a.offset - b.offset);
  const result = frames.map((f) => f.frame);
  if (sources) {
    const list = newSource();
    const dropped: NonNullable<StructSource["dropped"]> = [...loose];
    for (const f of frames) {
      const body = f.header.value;
      const bodySource = body && typeof body === "object" && "offset" in body ? sources.get(body) : undefined;
      const span = bodySource?.lines.get("offset");
      if (span) dropped.push({ key: "offset", span, position: f.header.key, ...(bodySource!.values.has("offset") ? {} : { group: true as const }) });
      if (Array.isArray(body)) {
        const itemsSource = sources.get(body);
        body.forEach((item, index) => {
          const itemSpan = itemsSource?.items[index] ?? f.header.node;
          dropped.push({ key: writtenItem(item), span: itemSpan, position: f.header.key, item: true });
        });
      }
    }
    if (dropped.length) list.dropped = dropped;
    for (const f of frames) {
      const body = f.header.value;
      const bodySource =
        body && typeof body === "object" ? sources.get(body) : undefined;
      const frameSource: StructSource = {
        ...(bodySource ?? newSource()),
        keys: new Map(bodySource?.keys),
        lines: new Map(bodySource?.lines),
        line: f.header.node,
        position: f.header.key,
      };
      frameSource.keys.set("offset", f.header.keyNode);
      frameSource.lines.set("offset", f.header.node);
      sources.set(f.frame, frameSource);
      list.items.push(f.header.node);
      list.itemValues.push(null);
    }
    sources.set(result, list);
  }
  return result;
}

function evaluate(
  entries: StructEntry[],
  ctx: LowerContext,
  sink?: InkDiagnostic[],
  options: TypedStructBodyOptions = {},
  containerKey = "",
  containerLine?: SourceSpan,
): {
  value: Record<string, unknown> | unknown[];
  headers: HeaderEntry[];
  hasArrayItems: boolean;
  loose: { key: string; span: SourceSpan }[];
} {
  const obj: Record<string, unknown> = {};
  const headers: HeaderEntry[] = [];
  const loose: { key: string; span: SourceSpan }[] = [];
  const source = newSource(containerLine);
  const literalItems = options.literalListKeys?.has(containerKey) ?? false;
  let arr: unknown[] | null = null;
  for (const entry of entries) {
    const shape = entry.shape;
    const line = entry.line;

    if (entry.kind === "item") {
      arr = arr ?? [];
      if (entry.children) {
        const sub = evaluate(entry.children, ctx, sink, options, "", line);
        arr.push(sub.value);
        source.items.push(line);
        source.itemValues.push(null);
      } else {
        const value = firstDescendant(shape, FIELD_VALUE_NAMES);
        if (value) {
          arr.push(
            literalItems
              ? readLiteralValue(value, ctx)
              : readTypedValue(value, ctx),
          );
          source.items.push(line);
          source.itemValues.push(value);
        }
      }
      continue;
    }

    if (entry.kind === "header") {
      const key = headerKey(entry, ctx);
      const keyNode = headerKeyNode(entry);
      if (entry.children) {
        const sub = evaluate(entry.children, ctx, sink, options, key, line);
        const keyed =
          key === KEYFRAMES_KEY
            ? keyframesFromPositionKeys(
                sub.headers,
                sub.hasArrayItems,
                sub.loose,
                sub.value,
                ctx,
                sink,
                options.sources,
              )
            : null;
        setStructField(obj, key, keyed ?? sub.value);
      } else {
        const empty = {};
        setStructField(obj, key, empty);
        options.sources?.set(empty, newSource(line));
      }
      headers.push({
        key,
        node: line,
        keyNode,
        offset: keyframeOffset(keyNode, key, ctx),
        value: obj[key],
      });
      source.keys.set(key, keyNode);
      source.lines.set(key, line);
      continue;
    }

    if (entry.kind === "property") {
      const keyNode = firstDescendant(shape, KEY_TOKEN_NAMES);
      const key = keyNode ? ctx.read(keyNode.from, keyNode.to).trim() : "";
      if (key) {
        const value = firstDescendant(shape, FIELD_VALUE_NAMES);
        setStructField(
          obj,
          key,
          options.literalKeys?.has(key)
            ? readLiteralValue(value, ctx)
            : readTypedValue(value, ctx),
        );
        source.keys.set(key, keyNode!);
        source.lines.set(key, line);
        if (value) source.values.set(key, value);
        else source.values.delete(key);
        loose.push({ key, span: line });
      }
      continue;
    }

    const text = ctx.read(line.from, line.to).trim();
    if (text) {
      const empty = {};
      setStructField(obj, text, empty);
      options.sources?.set(empty, newSource(line));
      source.keys.set(text, line);
      source.lines.set(text, line);
      loose.push({ key: text, span: line });
    }
  }
  const value = arr ?? obj;
  options.sources?.set(value, source);
  return { value, headers, hasArrayItems: arr != null, loose };
}

export function parseStructBodyTyped(
  contentNode: SyntaxNode | null,
  ctx: LowerContext,
  sink?: InkDiagnostic[],
  options: TypedStructBodyOptions = {},
): Record<string, unknown> {
  const entries = readStructBodyEntries(contentNode, ctx);
  if (entries.length === 0) {
    const empty = {};
    options.sources?.set(empty, newSource());
    return empty;
  }
  const result = evaluate(entries, ctx, sink, options);
  if (!Array.isArray(result.value)) {
    return result.value as Record<string, unknown>;
  }
  const spread = { ...result.value };
  options.sources?.set(spread, newSource());
  return spread;
}
