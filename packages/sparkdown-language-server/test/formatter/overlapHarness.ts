import { RangeSet } from "@codemirror/state";
import { SparkdownAnnotation, SparkdownCombinedAnnotator, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";

export const overlapDocument = new SparkdownDocument("test://overlap.sd", "sparkdown", 1, "*  *  *  x\n");

export const overlappingMarks = () => {
  const annotator = new SparkdownCombinedAnnotator();
  annotator.current.formatting.current = RangeSet.of([
    SparkdownAnnotation.mark("choice_mark" as const).range(0, 6),
    SparkdownAnnotation.mark("choice_mark" as const).range(3, 9),
  ]);
  return annotator;
};

export const keptEdit = { range: overlapDocument.range(1, 6), newText: " * " };
