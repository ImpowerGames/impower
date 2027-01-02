import { SparkdownAnnotations, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { Tree } from "@lezer/common";
import { type Position, type Range } from "vscode-languageserver";
import { outermostFlowAt } from "./flowBodies";
import { type Span } from "./formattingEdits";

export interface FormattingScope {
  from: number;
  to?: number;
  range?: Range | Position;
  walk: Partial<Span>;
  reachesEnd: boolean;
}

function sectionStarts(
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
): number[] {
  const starts: number[] = [];
  const mark = annotations.formatting.iter();
  while (mark.value) {
    if (
      mark.value.type === "scene_begin" ||
      (mark.value.type === "top_level_begin" &&
        !outermostFlowAt(tree, mark.from) &&
        document.positionAt(mark.from).character === 0 &&
        !/\s/.test(document.read(mark.from, mark.from + 1)))
    ) {
      starts.push(mark.from);
    }
    mark.next();
  }
  return starts;
}

const offsetOfEnd = (document: SparkdownDocument, range: Range | Position): number =>
  "end" in range ? document.offsetAt(range.end) : document.length;

export function formattingScope(
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  range: Range | Position | undefined,
  typedAt: Position | undefined,
  dirty: Span | undefined,
): FormattingScope {
  if (!dirty || document.length === 0 || range || typedAt) {
    return { from: 0, to: range && offsetOfEnd(document, range), range, walk: {}, reachesEnd: true };
  }
  const starts = sectionStarts(document, tree, annotations);
  const after = starts.findIndex((start) => start > dirty.from);
  const from = (after < 0 ? starts.at(-1) : starts[after - 1]) ?? 0;
  const to = starts.find((start) => start > dirty.to) ?? document.length;
  return { from, to, range: document.range(from, to), walk: { from, to }, reachesEnd: to >= document.length };
}
