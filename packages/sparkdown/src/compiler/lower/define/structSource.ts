import { ErrorType } from "../../types/Error";
import { normalizeKeyframes } from "../../syntax/contextEntries";
import { IGNORED_LIST_FIELD_CODE, KEYFRAMES_MIXED_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import { statementSource } from "../weave/debugMetadata";

export interface SourceSpan {
  from: number;
  to: number;
}

export interface OffsetEntry {
  span: SourceSpan;
  group?: true;
}

export interface StructSource {
  line?: SourceSpan;
  position?: string;
  dropped?: { key: string; span: SourceSpan; position?: string; group?: true; item?: true }[];
  mixed?: { span: SourceSpan; headers: { key: string; span: SourceSpan }[]; reported?: true };
  ignored?: SourceSpan[];
  offsets?: OffsetEntry[];
  unresolved?: Map<string, string>;
  unresolvedItems?: { name: string; span: SourceSpan }[];
  unread?: { key?: string; span: SourceSpan }[];
  keys: Map<string, SourceSpan>;
  values: Map<string, SourceSpan>;
  lines: Map<string, SourceSpan>;
  items: SourceSpan[];
  itemValues: (SourceSpan | null)[];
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

export const KEYFRAMES_KEY = "keyframes";
export const OFFSET_KEY = "offset";

export function keyframesAsList(value: unknown, emptyAsArray = false): unknown {
  return normalizeKeyframes(value, emptyAsArray);
}

export interface LooseEntry {
  key: string;
  keySpan: SourceSpan;
  span: SourceSpan;
}

export interface HeaderEntry {
  key: string;
  node: SourceSpan;
  keyNode: SourceSpan;
  offset: number | null;
  value: unknown;
}

export function recordOffsetEntries(
  source: StructSource,
  { headers, loose }: { headers: HeaderEntry[]; loose: LooseEntry[] },
): void {
  if (!source.lines.has(OFFSET_KEY)) return;
  source.offsets = [
    ...headers.filter((h) => h.key === OFFSET_KEY).map((h) => ({ span: h.node, group: true as const })),
    ...loose.filter((entry) => entry.key === OFFSET_KEY).map((entry) => ({ span: entry.span })),
  ];
}

function diagnose(
  sink: InkDiagnostic[] | undefined,
  ctx: LowerContext,
  node: SourceSpan,
  message: string,
  code?: string,
  severity = ErrorType.Error,
): void {
  if (!sink) return;
  sink.push({
    message,
    severity,
    source: statementSource(node, ctx),
    ...(code ? { code } : {}),
  });
}

const writtenItem = (item: unknown): string => {
  if (typeof item === "string") return item;
  const typed = item as { $type?: unknown; $name?: unknown } | null;
  return typed && typeof typed.$type === "string" && typeof typed.$name === "string"
    ? `${typed.$type}.${typed.$name}`
    : "";
};

const KEYFRAMES_MIXED_PROBLEM =
  "Keyframe positions and list entries cannot be mixed in one `keyframes { … }` block. Write every keyframe as a position (`(from) { … }`, `(40%) { … }`, `(to) { … }`) or every keyframe as a `{ … }` entry with an `offset`.";

const listHolds = (containerKey: string): string =>
  containerKey
    ? `A \`${containerKey}\` list holds only \`{ … }\` items.`
    : "A list holds only `{ … }` items.";

const POSITIONS_HOLD =
  "A `keyframes` block with positions holds only positions such as `(from)`.";

export function reportIgnoredFields(
  containerKey: string,
  { headers, hasArrayItems, loose }: { headers: HeaderEntry[]; hasArrayItems: boolean; loose: LooseEntry[] },
  source: StructSource,
  ctx: LowerContext,
  sink: InkDiagnostic[] | undefined,
): void {
  const isPosition = (h: HeaderEntry) => containerKey === KEYFRAMES_KEY && h.offset !== null;
  if (!hasArrayItems && !headers.some(isPosition)) return;
  const reportsPositions = hasArrayItems && !headers.every(isPosition);
  const fields = [
    ...headers
      .filter((h) => reportsPositions || !isPosition(h))
      .map((h) => ({ name: isPosition(h) ? `(${h.key})` : h.key, span: h.keyNode })),
    ...loose.map((entry) => ({ name: entry.key, span: entry.keySpan })),
  ];
  if (fields.length === 0) return;
  fields.sort((a, b) => a.span.from - b.span.from);
  source.ignored = fields.map((field) => field.span);
  const holds = hasArrayItems ? listHolds(containerKey) : POSITIONS_HOLD;
  for (const { name, span } of fields) {
    diagnose(
      sink,
      ctx,
      span,
      `\`${name}\` is ignored here. ${holds}`,
      IGNORED_LIST_FIELD_CODE,
      ErrorType.Warning,
    );
  }
}

interface PositionedFrame {
  offset: number;
  frame: Record<string, unknown>;
  header: HeaderEntry;
}

function buildPositionedFrames(
  headers: HeaderEntry[],
  ctx: LowerContext,
  sink: InkDiagnostic[] | undefined,
): PositionedFrame[] {
  const seen = new Set<number>();
  const frames: PositionedFrame[] = [];
  for (const h of headers) {
    const offset = h.offset!;
    if (offset < 0 || offset > 1) {
      diagnose(sink, ctx, h.node, `Keyframe position \`(${h.key})\` must be between 0% and 100%.`);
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
  return frames;
}

function recordKeyframeSources(
  frames: readonly PositionedFrame[],
  result: unknown[],
  loose: LooseEntry[],
  written: StructSource | undefined,
  sources: WeakMap<object, StructSource>,
): void {
  const list = newSource();
  if (written?.ignored) list.ignored = written.ignored;
  if (written?.unread) list.unread = written.unread;
  const dropped: NonNullable<StructSource["dropped"]> = [...loose];
  for (const f of frames) {
    const body = f.header.value;
    const bodySource = body && typeof body === "object" ? sources.get(body) : undefined;
    if (Array.isArray(body)) {
      body.forEach((item, index) => {
        const itemSpan = bodySource?.items[index] ?? f.header.node;
        dropped.push({ key: writtenItem(item), span: itemSpan, position: f.header.key, item: true });
      });
      for (const { name, span } of bodySource?.unresolvedItems ?? []) {
        dropped.push({ key: name, span, position: f.header.key, item: true });
      }
    } else {
      for (const entry of bodySource?.offsets ?? []) {
        dropped.push({ key: OFFSET_KEY, position: f.header.key, ...entry });
      }
    }
  }
  if (dropped.length) list.dropped = dropped;
  for (const f of frames) {
    const body = f.header.value;
    const bodySource = body && typeof body === "object" ? sources.get(body) : undefined;
    const frameSource: StructSource = {
      ...(bodySource ?? newSource()),
      keys: new Map(bodySource?.keys),
      lines: new Map(bodySource?.lines),
      line: f.header.node,
      position: f.header.key,
    };
    frameSource.keys.set(OFFSET_KEY, f.header.keyNode);
    frameSource.lines.set(OFFSET_KEY, f.header.node);
    sources.set(f.frame, frameSource);
    list.items.push(f.header.node);
    list.itemValues.push(null);
  }
  sources.set(result, list);
}

export function keyframesFromPositionKeys(
  headers: HeaderEntry[],
  hasArrayItems: boolean,
  loose: LooseEntry[],
  value: unknown,
  ctx: LowerContext,
  sink: InkDiagnostic[] | undefined,
  sources?: WeakMap<object, StructSource>,
): unknown[] | null {
  const valueSource = value && typeof value === "object" ? sources?.get(value) : undefined;
  if (hasArrayItems && valueSource && loose.length) valueSource.dropped = [...loose];
  if (headers.length === 0) return null;
  const positioned = headers.every((h) => h.offset != null);
  if (hasArrayItems) {
    if (positioned) {
      diagnose(sink, ctx, headers[0]!.node, KEYFRAMES_MIXED_PROBLEM, KEYFRAMES_MIXED_CODE);
    }
    if (valueSource) {
      valueSource.mixed = {
        span: headers[0]!.node,
        headers: headers.map((h) => ({ key: h.key, span: h.keyNode })),
        ...(positioned ? { reported: true as const } : {}),
      };
    }
    return null;
  }
  if (!positioned) return null;
  const frames = buildPositionedFrames(headers, ctx, sink);
  const result = frames.map((f) => f.frame);
  if (sources) recordKeyframeSources(frames, result, loose, valueSource, sources);
  return result;
}
