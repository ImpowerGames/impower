import { MapMode, type Range, RangeValue } from "@codemirror/state";
import { sameJson } from "../validators/inputTables";
import type { SparkdownAnnotation } from "./SparkdownAnnotation";

export class AnnotationSource extends RangeValue {
  override mapMode = MapMode.Simple;

  constructor(readonly annotation: SparkdownAnnotation) {
    super();
  }
}

export interface EmittedAnnotations<T extends SparkdownAnnotation = SparkdownAnnotation> {
  marks: Range<T>[];
  sources: Range<AnnotationSource>[];
}

export function recordSources<T extends SparkdownAnnotation>(
  { marks, sources }: EmittedAnnotations<T>,
  first: number,
  node: { readonly from: number; readonly to: number },
): void {
  for (let i = first; i < marks.length; i++) {
    const { from, to, value } = marks[i]!;
    if (from !== node.from || to !== node.to) {
      value.offNode = true;
      value.mapMode = MapMode.Simple;
      sources.push(new AnnotationSource(value).range(node.from, node.to));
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
      return same ? new AnnotationSource(same).range(source.from, source.to) : source;
    }),
    unchanged: new Set(keptFor.values()),
  };
}
