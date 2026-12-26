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
  removedOutside: Range<T>[],
): EmittedAnnotations<T> {
  if (removedOutside.length === 0) return { marks, sources };
  const removedFrom = new Map<number, Range<T>[]>();
  for (const mark of removedOutside) {
    const found = removedFrom.get(mark.from);
    if (found) found.push(mark);
    else removedFrom.set(mark.from, [mark]);
  }
  const unchanged = new Map<SparkdownAnnotation, T>();
  const kept = marks.map((mark) => {
    const candidates = mark.value.offNode ? removedFrom.get(mark.from) : undefined;
    const index = candidates?.findIndex(({ to, value }) => to === mark.to && sameJson(value.type, mark.value.type)) ?? -1;
    if (index < 0) return mark;
    const [same] = candidates!.splice(index, 1);
    unchanged.set(mark.value, same!.value);
    return same!;
  });
  if (unchanged.size === 0) return { marks, sources };
  return {
    marks: kept,
    sources: sources.map((source) => {
      const same = unchanged.get(source.value.annotation);
      return same ? new AnnotationSource(same).range(source.from, source.to) : source;
    }),
  };
}
