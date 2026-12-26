import { MapMode, type Range, RangeValue } from "@codemirror/state";
import { sameJson } from "../validators/inputTables";
import type { Tree } from "@lezer/common";
import type { SparkdownAnnotation } from "./SparkdownAnnotation";

export class AnnotationSource extends RangeValue {
  override mapMode = MapMode.Simple;

  constructor(
    readonly annotation: SparkdownAnnotation,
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
  readonly onLeave?: boolean;
}

export function recordSources<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  first: number,
  node: { readonly from: number; readonly to: number },
  onLeave = false,
): void {
  for (let i = first; i < marks.length; i++) {
    const { from, to, value } = marks[i]!;
    if (from !== node.from || to !== node.to) {
      value.offNode = true;
      value.mapMode = MapMode.Simple;
      sources.push(new AnnotationSource(value, onLeave).range(node.from, node.to));
    }
  }
}

export function keepUnchanged<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  replacedOutside: Range<T>[],
): EmittedAnnotations<T> & { unchanged: ReadonlySet<SparkdownAnnotation> } {
  if (replacedOutside.length === 0) return { marks, sources, unchanged: new Set() };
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
      return same ? new AnnotationSource(same, source.value.onLeave).range(source.from, source.to) : source;
    }),
    unchanged: new Set(keptFor.values()),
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
  for (const { from, value } of marks) {
    if (from >= walkFrom && from <= walkTo) continue;
    places.add(from);
    const key = `${nodeOf.get(value)}:${from < walkFrom}`;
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

export function emptyNodesStarting(tree: Tree, node: EmittingNode): number {
  let found = 0;
  let inside = false;
  tree.iterate({
    from: node.from,
    to: node.from,
    enter: ({ from, to, node: { firstChild } }) => {
      if (inside && from === node.from && to === from && !firstChild) found++;
      inside ||= from === node.from && to === node.to;
    },
  });
  return found;
}
