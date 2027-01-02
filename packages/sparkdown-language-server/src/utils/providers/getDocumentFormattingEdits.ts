import {
  type FormatType,
  SparkdownAnnotations,
  SparkdownCombinedAnnotator,
  SparkdownDocument,
} from "@impower/sparkdown/src/compiler/documents";
import { sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import { ChangeSet, Text } from "@codemirror/state";
import { Tree } from "@lezer/common";
import { type FormattingOptions, type Position, type TextEdit } from "vscode-languageserver";
import { type Range, TextDocument } from "vscode-languageserver-textdocument";
import { hasLinesToMove, withBlockLines } from "./blockLineBreaks";
import { BlankLines } from "./formatting/blankLines";
import { type FormattingEdit, FormattingEdits, isInRange, type Span } from "./formatting/formattingEdits";
import { formattingScope, type FormattingScope } from "./formatting/formattingScope";
import { LineIndentation } from "./formatting/lineIndentation";
import { compactEmptyBlocks } from "./formatting/rewrites/compactEmptyBlocks";
import { compactEmptyBraces } from "./formatting/rewrites/compactEmptyBraces";
import { foldElseIf } from "./formatting/rewrites/foldElseIf";
import { type FragmentFormatter, joinHeaders } from "./formatting/rewrites/joinHeaders";
import { normalizeQuotes } from "./formatting/rewrites/normalizeQuotes";
import { type Rewrite } from "./formatting/rewrites/rewrite";
import { rewriteTables } from "./formatting/rewrites/rewriteTables";
import { dropEditsInHeaders, failOnOverlap, type OverlapReporter, resolveFormattingConflicts } from "./formatting/settleEdits";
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

export const getFormatting = (
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  formatFragment: FragmentFormatter,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: Span,
): FormattingEdit[] => {
  const scope = formattingScope(document, tree, annotations, formattingRange, formattingOnType, incrementalDirtyRange);
  const edits = new FormattingEdits(document, formattingOnType ? undefined : scope.range);
  const spacing = new TokenSpacing(document, tree, edits, annotations, scope);
  const blankLines = new BlankLines(document, tree, edits, options, formattingOnType);
  const indentation = new LineIndentation(document, tree, edits, options, blankLines);
  applyMarks(annotations, scope, { spacing, indentation, blankLines });
  if (scope.reachesEnd) blankLines.endFile();
  if (!tree) return edits.inOrder();

  const rewrite: Rewrite = { document, tree, walk: scope.walk, edits };
  foldElseIf(rewrite);
  compactEmptyBlocks(rewrite);
  compactEmptyBraces(rewrite);
  const joinedHeaders = joinHeaders(rewrite, options, formatFragment);
  normalizeQuotes(rewrite);
  rewriteTables(rewrite, joinedHeaders);
  return dropEditsInHeaders(edits.inOrder(), document, joinedHeaders);
};

const mappedRange = (
  document: SparkdownDocument,
  laidOut: SparkdownDocument,
  changes: ChangeSet,
  range: Range | Position,
): Range | Position => {
  const mapped = (position: Position, side: -1 | 1) => laidOut.positionAt(changes.mapPos(document.offsetAt(position), side));
  return "start" in range ? { start: mapped(range.start, -1), end: mapped(range.end, 1) } : mapped(range, -1);
};

const changesOf = (document: SparkdownDocument, edits: readonly TextEdit[]): ChangeSet =>
  ChangeSet.of(
    edits.map(({ range, newText }) => ({ from: document.offsetAt(range.start), to: document.offsetAt(range.end), insert: newText })),
    document.length,
  );

const withText = (document: SparkdownDocument, text: string): SparkdownDocument =>
  new SparkdownDocument(document.uri, document.languageId, document.version, text);

const isWanted =
  (document: SparkdownDocument, range: Range | Position | undefined) =>
  ({ from, to }: Span): boolean =>
    !range || isInRange(document, document.range(from, to), range);

const editsWithBlockLines = (
  document: SparkdownDocument,
  spaced: readonly TextEdit[],
  options: FormattingOptions,
  reportOverlap: OverlapReporter,
  formattingRange?: Range | Position,
): TextEdit[] | undefined => {
  const spacing = changesOf(document, spaced);
  const spacedDocument = withText(document, TextDocument.applyEdits(document, [...spaced]));
  const spacedRange = formattingRange && mappedRange(document, spacedDocument, spacing, formattingRange);
  const tree = sharedSparkdownParser(document.uri).parse(spacedDocument.getText());
  const laidOut = withBlockLines(spacedDocument, tree, isWanted(spacedDocument, spacedRange));
  if (!laidOut) return undefined;
  const final = withText(document, laidOut.text);
  const annotator = new SparkdownCombinedAnnotator();
  annotator.create(laidOut.tree, Text.of(laidOut.text.split("\n")), new Set(["formatting"]), document.uri);
  const range = spacedRange && mappedRange(spacedDocument, final, laidOut.changes, spacedRange);
  const edits = formattingEdits(final, laidOut.tree, annotator.get(), options, reportOverlap, range);
  const composed: TextEdit[] = [];
  spacing
    .compose(laidOut.changes)
    .compose(changesOf(final, edits))
    .iterChanges((from, to, _from, _to, inserted) => {
      composed.push({ range: document.range(from, to), newText: inserted.toString() });
    });
  return composed;
};

const formattingEdits = (
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  reportOverlap: OverlapReporter,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: Span,
): TextEdit[] => {
  const formatFragment: FragmentFormatter = (fragment, fragmentTree, fragmentAnnotations, fragmentOptions) =>
    formatDocument(fragment, fragmentTree, fragmentAnnotations, fragmentOptions, reportOverlap);
  const edits = getFormatting(
    document,
    tree,
    annotations,
    options,
    formatFragment,
    formattingRange,
    formattingOnType,
    incrementalDirtyRange,
  );
  return resolveFormattingConflicts(edits, document, formattingOnType, reportOverlap);
};

const formatDocument = (
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  options: FormattingOptions,
  reportOverlap: OverlapReporter,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: Span,
): TextEdit[] => {
  const edits = formattingEdits(
    document,
    tree,
    annotations,
    options,
    reportOverlap,
    formattingRange,
    formattingOnType,
    incrementalDirtyRange,
  );
  if (!tree || formattingOnType || !hasLinesToMove(document, tree, incrementalDirtyRange, isWanted(document, formattingRange))) return edits;
  return editsWithBlockLines(document, edits, options, reportOverlap, formattingRange) ?? edits;
};

export const getDocumentFormattingEdits = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations | undefined,
  options: FormattingOptions,
  formattingRange?: Range | Position,
  formattingOnType?: Position,
  incrementalDirtyRange?: Span,
  reportOverlap: OverlapReporter = failOnOverlap,
): TextEdit[] | undefined => {
  if (!document || !annotations) return undefined;
  return formatDocument(
    document,
    tree,
    annotations,
    options,
    reportOverlap,
    formattingRange,
    formattingOnType,
    incrementalDirtyRange,
  );
};
