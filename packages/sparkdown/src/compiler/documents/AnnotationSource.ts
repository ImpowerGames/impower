import { MapMode, type Range, RangeValue } from "@codemirror/state";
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
