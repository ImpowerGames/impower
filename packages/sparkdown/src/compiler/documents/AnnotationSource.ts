import { MapMode, type Range, RangeValue } from "@codemirror/state";
import { sameJson } from "../validators/inputTables";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import type { SparkdownAnnotation } from "./SparkdownAnnotation";

export class AnnotationSource extends RangeValue {
  override mapMode = MapMode.Simple;

  constructor(
    readonly annotation: SparkdownAnnotation,
    readonly startDepth: number,
    readonly onLeave = false,
  ) {
    super();
  }
}

export interface EmittedAnnotations<T extends SparkdownAnnotation = SparkdownAnnotation> {
  marks: Range<T>[];
  sources: Range<AnnotationSource>[];
}

export interface EmittingNode {
  readonly from: number;
  readonly to: number;
  readonly startDepth: number;
  readonly onLeave: boolean;
}

function startDepthOf({ from, node }: SyntaxNodeRef): number {
  let depth = 0;
  for (let outer: SyntaxNode | null = node; outer?.from === from; outer = outer.parent) {
    if (outer.to > from) depth++;
  }
  return depth;
}

export function recordSources<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  first: number,
  node: SyntaxNodeRef,
  walkFrom: number,
  onLeave = false,
): void {
  const startDepth = node.from === node.to || node.from < walkFrom ? startDepthOf(node) : 0;
  for (let i = first; i < marks.length; i++) {
    const { from, to, value } = marks[i]!;
    if (from === node.from && to === node.to) {
      value.startDepth = startDepth;
    } else {
      value.offNode = true;
      value.mapMode = MapMode.Simple;
      sources.push(new AnnotationSource(value, startDepth, onLeave).range(node.from, node.to));
    }
  }
}

type Placed<T> = Pick<Range<RangeValue>, "from" | "to"> & { readonly value: T };

export function ownNode({ from, to, value }: Placed<SparkdownAnnotation>): EmittingNode {
  return { from, to, startDepth: value.startDepth, onLeave: false };
}

export function sourceNode({ from, to, value }: Placed<AnnotationSource>): EmittingNode {
  return { from, to, startDepth: value.startDepth, onLeave: value.onLeave };
}

export function emitsBefore(kept: EmittingNode, added: EmittingNode): boolean {
  if (kept.from < added.from) return !(kept.onLeave && kept.to >= added.to);
  if (kept.from > added.from) return added.onLeave && kept.to <= added.to;
  return added.onLeave || (kept.from === kept.to && kept.startDepth < added.startDepth);
}

export function keepUnchanged<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  replacedOutside: Range<T>[],
): EmittedAnnotations<T> {
  if (replacedOutside.length === 0) return { marks, sources };
  const replacedFrom = new Map<number, Range<T>[]>();
  for (const mark of replacedOutside) {
    const found = replacedFrom.get(mark.from);
    if (found) found.push(mark);
    else replacedFrom.set(mark.from, [mark]);
  }
  const keptFor = new Map<SparkdownAnnotation, T>();
  const kept = marks.map((mark) => {
    const candidates = mark.value.offNode ? replacedFrom.get(mark.from) : undefined;
    const index = candidates?.findIndex(({ to, value }) => to === mark.to && sameJson(value.type, mark.value.type)) ?? -1;
    if (index < 0) return mark;
    const [same] = candidates!.splice(index, 1);
    keptFor.set(mark.value, same!.value);
    return same!;
  });
  return {
    marks: kept,
    sources: sources.map((source) => {
      const same = keptFor.get(source.value.annotation);
      if (!same) return source;
      const { startDepth, onLeave } = source.value;
      return new AnnotationSource(same, startDepth, onLeave).range(source.from, source.to);
    }),
  };
}

export function placesOutside<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  walkFrom: number,
  walkTo: number,
): { places: ReadonlySet<number>; spans: { filterFrom: number; filterTo: number }[] } {
  const places = new Set<number>();
  const byNode = new Map<string, { filterFrom: number; filterTo: number }>();
  const nodeOf = new Map(sources.map(({ from, to, value }) => [value.annotation, `${from}:${to}`]));
  for (const { from, to, value } of marks) {
    if (from >= walkFrom && from <= walkTo) continue;
    places.add(from);
    const key = `${nodeOf.get(value) ?? `${from}:${to}`}:${from < walkFrom}`;
    const span = byNode.get(key);
    if (!span) {
      byNode.set(key, { filterFrom: from, filterTo: from });
      continue;
    }
    span.filterFrom = Math.min(span.filterFrom, from);
    span.filterTo = Math.max(span.filterTo, from);
  }
  const spans: { filterFrom: number; filterTo: number }[] = [];
  for (const span of [...byNode.values()].sort((a, b) => a.filterFrom - b.filterFrom)) {
    const last = spans.at(-1);
    if (last && span.filterFrom <= last.filterTo) last.filterTo = Math.max(last.filterTo, span.filterTo);
    else spans.push(span);
  }
  return { places, spans };
}
