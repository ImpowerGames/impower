import {
  type FormatType,
  SparkdownAnnotations,
  SparkdownCombinedAnnotator,
  SparkdownDocument,
} from "@impower/sparkdown/src/compiler/documents";
import { Tree } from "@lezer/common";
import { type FormattingOptions, type Position, type TextEdit } from "vscode-languageserver";
import { type Range } from "vscode-languageserver-textdocument";
import { BlankLines } from "./formatting/blankLines";
import { FormattingEdits, type Span } from "./formatting/formattingEdits";
import { formattingScope, type FormattingScope, requestedSpan } from "./formatting/formattingScope";
import { HeldScript } from "./formatting/heldScript";
import { LineIndentation } from "./formatting/lineIndentation";
import { type FormatRequest, readRewritten } from "./formatting/rewrittenScript";
import { failOnOverlap, type OverlapReporter, resolveFormattingConflicts } from "./formatting/settleEdits";
import { changesOfEdits, editsOfChanges } from "./formatting/textChanges";
import { isSpacingMark, TokenSpacing } from "./formatting/tokenSpacing";

interface MarkHandlers {
  spacing: TokenSpacing;
  indentation: LineIndentation;
  blankLines: BlankLines;
}

function applyMark({ spacing, indentation, blankLines }: MarkHandlers, type: FormatType, from: number, to: number): void {
  if (isSpacingMark(type)) spacing.space(type, from, to);
  else if (type === "choice_mark") spacing.spaceChoiceMarks(from, to);
  else if (type === "indent") indentation.indent(from, to);
  else if (type === "trailing") blankLines.trimLineEnd(from, to);
  else if (type === "scene_begin") blankLines.separateScene(from);
  else if (type === "top_level_begin") blankLines.separateTopLevel(from);
  else if (type === "newline") blankLines.endLine(from);
}

function applyMarks(annotations: SparkdownAnnotations, scope: FormattingScope, handlers: MarkHandlers): void {
  const mark = annotations.formatting.iter(scope.from);
  const nextMark = annotations.formatting.iter(scope.from);
  nextMark.next();
  while (mark.value) {
    if (scope.to != null && mark.from > scope.to) return;
    if (nextMark.value) handlers.indentation.foresee(nextMark.value.type, nextMark.from, nextMark.to);
    applyMark(handlers, mark.value.type, mark.from, mark.to);
    mark.next();
    nextMark.next();
  }
  handlers.indentation.indentTagLines();
}

function whitespaceEdits(
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  { scope, typedAt }: FormatRequest,
  reportOverlap: OverlapReporter,
): TextEdit[] {
  const edits = new FormattingEdits(document, scope.range);
  const spacing = new TokenSpacing(document, tree, edits, annotations, scope);
  const blankLines = new BlankLines(document, tree, edits, options, typedAt);
  const indentation = new LineIndentation(document, tree, edits, options, blankLines);
  applyMarks(annotations, scope, { spacing, indentation, blankLines });
  if (scope.reachesEnd) blankLines.endFile();
  return resolveFormattingConflicts(edits.inOrder(), document, typedAt, reportOverlap);
}

export const getDocumentFormattingEdits = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  annotator: SparkdownCombinedAnnotator | undefined,
  options: FormattingOptions,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: Span,
  reportOverlap: OverlapReporter = failOnOverlap,
): TextEdit[] | undefined => {
  if (!document || !annotator) return undefined;
  const annotations = annotator.get();
  const requested = requestedSpan(document, formattingRange, formattingOnType, incrementalDirtyRange);
  const scope = formattingScope(document, tree, annotations, requested, formattingRange);
  const typesInLastLine = formattingOnType?.line === document.lineAt(document.length);
  const request: FormatRequest = {
    scope: { ...scope, reachesEnd: scope.reachesEnd && !typesInLastLine },
    typedAt: formattingOnType,
  };
  if (!tree) return whitespaceEdits(document, tree, annotations, options, request, reportOverlap);
  const { changes, result } = readRewritten(
    new HeldScript(document, tree, annotator),
    request,
    reportOverlap,
    (script, here) => {
      const edits = whitespaceEdits(script.document, script.tree, script.annotations(), options, here, reportOverlap);
      return { edits, spacing: changesOfEdits(script.document, edits) };
    },
  );
  return changes.empty ? result.edits : editsOfChanges(document, changes.compose(result.spacing));
};
