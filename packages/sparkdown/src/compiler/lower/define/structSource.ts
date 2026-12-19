import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode } from "@lezer/common";
import { ErrorType } from "../../../runtime/Error";
import { braceBodyParts } from "../../syntax/braceBlocks";
import { KEYFRAMES_MIXED_CODE, type InkDiagnostic } from "../../types/diagnosticTypes";
import type { LowerContext } from "../context";
import {
  sparkleBlockContent,
  sparkleBlockEntries,
  sparkleControlBranches,
  sparkleElementParts,
  sparklePartNodes,
} from "../sparkle/sparkleBlockEntries";
import { joinSparkleContinuations, type SparkleJoins } from "../sparkle/sparkleContinuations";
import { statementSource } from "../weave/debugMetadata";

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

export function keyframesAsList(value: unknown): unknown {
  return value && typeof value === "object" && !Array.isArray(value)
    ? [value]
    : value;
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
  return typed && typeof typed.$type === "string" && typeof typed.$name === "string"
    ? `${typed.$type}.${typed.$name}`
    : "";
};

export const KEYFRAMES_MIXED_PROBLEM =
  "Keyframe positions and list entries cannot be mixed in one `keyframes { … }` block. Write every keyframe as a position (`(from) { … }`, `(40%) { … }`, `(to) { … }`) or every keyframe as a `{ … }` entry with an `offset`.";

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
  loose: { key: string; span: SourceSpan }[],
  sources: WeakMap<object, StructSource>,
): void {
  const list = newSource();
  const dropped: NonNullable<StructSource["dropped"]> = [...loose];
  for (const f of frames) {
    const body = f.header.value;
    const bodySource =
      body && typeof body === "object" && "offset" in body ? sources.get(body) : undefined;
    const span = bodySource?.lines.get("offset");
    if (span) {
      dropped.push({
        key: "offset",
        span,
        position: f.header.key,
        ...(bodySource!.values.has("offset") ? {} : { group: true as const }),
      });
    }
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
    const bodySource = body && typeof body === "object" ? sources.get(body) : undefined;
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
    if (positioned) {
      diagnose(sink, ctx, headers[0]!.node, KEYFRAMES_MIXED_PROBLEM, KEYFRAMES_MIXED_CODE);
    }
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
  const frames = buildPositionedFrames(headers, ctx, sink);
  const result = frames.map((f) => f.frame);
  if (sources) recordKeyframeSources(frames, result, loose, sources);
  return result;
}

export type StructEntryKind = "header" | "other";

export interface StructEntrySpan {
  from: number;
  to: number;
}

export interface StructEntry {
  kind: StructEntryKind;
  shape: SyntaxNode;
  line: StructEntrySpan;
  children: StructEntry[] | null;
  element?: boolean;
  continuations?: SyntaxNode[];
}

export function readStructBodyEntries(
  contentNode: SyntaxNode | null,
  _ctx: LowerContext,
): StructEntry[] {
  if (!contentNode) return [];
  const joins = joinSparkleContinuations(contentNode);
  const entries: StructEntry[] = [];
  const walk = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauSparkleBraceBody") {
        entries.push(...elementEntries(sparkleBlockEntries(child), joins));
      } else {
        walk(child);
      }
    }
  };
  walk(contentNode);
  return entries;
}

function elementEntries(nodes: SyntaxNode[], joins: SparkleJoins): StructEntry[] {
  const entries: StructEntry[] = [];
  for (const node of nodes) {
    if (node.name === "LuauSparkleElementContinuation" || joins.joined.has(node.from)) continue;
    if (node.name === "LuauSparkleElement") {
      const parts = sparkleElementParts(node);
      const block = parts.block ?? joins.blocks.get(node.from);
      const content = block ? sparkleBlockContent(block) : null;
      const children = block
        ? content
          ? elementEntries(sparkleBlockEntries(content), joins)
          : []
        : null;
      if (!parts.args) {
        entries.push({
          kind: block ? "header" : "other",
          shape: node,
          line: node,
          element: true,
          children,
          continuations: joins.continuations.get(node.from)?.flatMap(sparklePartNodes),
        });
      } else if (children) {
        entries.push(...children);
      }
    } else {
      for (const branch of sparkleControlBranches(node)) {
        entries.push(...elementEntries(sparkleBlockEntries(branch.content), joins));
      }
    }
  }
  return entries;
}

export function blockOpenBrace(body: SyntaxNode): SyntaxNode | null {
  const { begin } = braceBodyParts(body);
  return begin ? (getDescendent("LuauStructBlockOpen", begin) ?? null) : null;
}

export function blockIsClosed(body: SyntaxNode): boolean {
  const { end } = braceBodyParts(body);
  return !!end && end.to > end.from && !!getDescendent("LuauStructBlockClose", end);
}
