import { RangeSet } from "@codemirror/state";
import { SparkdownAnnotation, SparkdownCombinedAnnotator, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";

export const overlapDocument = new SparkdownDocument("test://overlap.sd", "sparkdown", 1, "*  *  *  x\n");

export const overlappingMarks = () => ({
  ...new SparkdownCombinedAnnotator().get(),
  formatting: RangeSet.of([
    SparkdownAnnotation.mark("choice_mark" as const).range(0, 6),
    SparkdownAnnotation.mark("choice_mark" as const).range(3, 9),
  ]),
});

export const keptEdit = { range: overlapDocument.range(1, 6), newText: " * " };
