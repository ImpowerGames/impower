import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type Position, type TextEdit } from "vscode-languageserver";
import { type FormattingEdit, type Span } from "./formattingEdits";

const PRECEDENCE: Record<string, number> = {
  trailing_comma_insert: 100,
  trailing_comma_delete: 100,
  quote_normalize: 100,
  empty_block_compact: 100,
  opener_join: 110,
  table_join: 110,
  elseif_join: 110,
  elseif_drop_end: 110,
  choice_mark: 100,
  blankline_insert: 100,
  blankline: 90,
  newline: 90,
  indent: 80,
  keyword_separator: 70,
  separator: 60,
  extra: 50,
  trailing: 40,
};

const FOLD_EDITS = new Set(["elseif_join", "elseif_drop_end"]);

const precedence = (type: string) => PRECEDENCE[type] ?? 0;

const MERGEABLE: Set<string> = new Set([
  "separator|separator",
  "extra|extra",
  "keyword_separator|separator",
  "keyword_separator|keyword_separator",
  "separator|extra",
  "keyword_separator|extra",
]);

const isMergeable = (a: string, b: string) =>
  MERGEABLE.has(`${a}|${b}`) || MERGEABLE.has(`${b}|${a}`);

const foldQuoteRewrites = (
  resolved: FormattingEdit[],
  quotes: FormattingEdit[],
  start: (e: TextEdit) => number,
  end: (e: TextEdit) => number,
): TextEdit[] => {
  const result: FormattingEdit[] = [];
  let i = 0;
  for (const quote of quotes) {
    const q = structuredClone(quote);
    const from = start(q);
    const to = end(q);
    while (i < resolved.length && end(resolved[i]!) <= from) {
      result.push(resolved[i]!);
      i++;
    }
    const last = result.at(-1);
    if (last && end(last) === from) {
      result.pop();
      q.newText = last.newText + q.newText;
      q.range.start = last.range.start;
    }
    while (i < resolved.length && start(resolved[i]!) <= to) {
      const other = resolved[i]!;
      if (start(other) === to) {
        q.newText += other.newText;
        q.range.end = other.range.end;
      }
      i++;
    }
    result.push(q);
  }
  result.push(...resolved.slice(i));
  return result;
};

export type OverlapReporter = (overlap: string) => void;

export const failOnOverlap: OverlapReporter = (overlap) => {
  throw new Error(`Formatting edits overlap: ${overlap}`);
};

export const logOverlap: OverlapReporter = (overlap) => console.error("ERROR:", overlap);

const describeEdit = (document: SparkdownDocument, { range, newText, type }: FormattingEdit): string =>
  JSON.stringify({
    line: range.start.line + 1,
    offset: document.offsetAt(range.start),
    oldText: document.getText(range),
    newText,
    type,
  });

export const dropEditsInHeaders = (
  edits: readonly FormattingEdit[],
  document: SparkdownDocument,
  headers: readonly Span[],
): FormattingEdit[] =>
  edits.filter((edit) => {
    const from = document.offsetAt(edit.range.start);
    const to = document.offsetAt(edit.range.end);
    return !headers.some(
      (header) =>
        header.from <= from &&
        to <= header.to &&
        !(edit.type === "opener_join" && header.from === from && header.to === to),
    );
  });

export const resolveFormattingConflicts = (
  edits: FormattingEdit[] | undefined,
  document: SparkdownDocument,
  formattingOnType?: Position,
  reportOverlap: OverlapReporter = failOnOverlap,
): TextEdit[] => {
  const result: FormattingEdit[] = [];
  if (!edits) return result;

  const start = (e: TextEdit) => document.offsetAt(e.range.start);
  const end = (e: TextEdit) => document.offsetAt(e.range.end);

  const finalNewline = edits.find((e) => e.type === "final_newline");
  if (finalNewline) {
    const rest = resolveFormattingConflicts(
      edits.filter((e) => e !== finalNewline),
      document,
      formattingOnType,
      reportOverlap,
    );
    const last = rest.at(-1);
    if (last && end(last) === start(finalNewline)) last.newText += finalNewline.newText;
    else rest.push(finalNewline);
    return rest;
  }

  if (edits.some((e) => e.type === "quote_normalize")) {
    const rest = resolveFormattingConflicts(
      edits.filter((e) => e.type !== "quote_normalize"),
      document,
      formattingOnType,
      reportOverlap,
    ) as FormattingEdit[];
    const quotes = edits.filter((e) => e.type === "quote_normalize");
    return foldQuoteRewrites(rest, quotes, start, end);
  }

  const folds = edits.filter((e) => FOLD_EDITS.has(e.type));
  if (folds.length > 0) {
    let next = 0;
    edits = edits.filter((e) => {
      while (next < folds.length && start(folds[next]!) <= start(e)) next += 1;
      const fold = folds[next - 1];
      return !fold || FOLD_EDITS.has(e.type) || start(e) >= end(fold) || end(e) > end(fold);
    });
  }

  const unionInto = (
    keep: FormattingEdit,
    other: FormattingEdit,
  ) => {
    if (start(other) < start(keep)) keep.range.start = other.range.start;
    if (end(other) > end(keep)) keep.range.end = other.range.end;
  };

  for (let i = 0; i < edits.length; i++) {
    const curr = structuredClone(edits[i])!;
    const prev = result.at(-1);
    const touchesFold =
      !!prev && end(prev) === start(curr) && (FOLD_EDITS.has(prev.type) || FOLD_EDITS.has(curr.type));
    if (!prev || end(prev) < start(curr) || touchesFold) {
      result.push(curr);
      continue;
    }

    const blanklineIndentMerge =
      (prev.type === "blankline" && curr.type === "indent") ||
      (prev.type === "indent" && curr.type === "blankline");
    if (blanklineIndentMerge) {
      const blankline = prev.type === "blankline" ? prev : curr;
      const indent = prev.type === "indent" ? prev : curr;
      const indentLineHasContent =
        /[^ \t\r\n]/.test(document.getLineText(indent.range.start.line));
      const shouldConcat = indentLineHasContent || formattingOnType;
      unionInto(prev, curr);
      if (shouldConcat) {
        if (prev.type === "blankline") prev.newText += indent.newText;
        else prev.newText = blankline.newText + prev.newText;
      } else {
        if (prev.type === "indent") prev.newText = blankline.newText;
      }
      prev.type = "blankline";
      continue;
    }

    const blanklineInsertIndent =
      (prev.type === "blankline_insert" && curr.type === "indent") ||
      (prev.type === "indent" && curr.type === "blankline_insert");
    if (blanklineInsertIndent) {
      const insert = prev.type === "blankline_insert" ? prev : curr;
      const indent = prev.type === "indent" ? prev : curr;
      if (start(insert) === start(indent) && end(insert) === start(insert)) {
        prev.range = indent.range;
        prev.newText = insert.newText + indent.newText;
        prev.type = "blankline_insert";
        continue;
      }
    }

    if (isMergeable(prev.type, curr.type)) {
      if (precedence(curr.type) > precedence(prev.type)) {
        unionInto(curr, prev);
        result.pop();
        result.push(curr);
      } else {
        unionInto(prev, curr);
      }
      continue;
    }

    if (precedence(curr.type) > precedence(prev.type)) {
      result.pop();
      result.push(curr);
      continue;
    }
    if (precedence(curr.type) < precedence(prev.type)) {
      continue;
    }

    if (curr.newText === "" && prev.newText === "") {
      prev.range.end = curr.range.end;
      continue;
    }
    if (end(prev) === start(curr)) {
      prev.newText += curr.newText;
      prev.range.end = curr.range.end;
      continue;
    }
    reportOverlap(`${describeEdit(document, prev)} overlaps with ${describeEdit(document, curr)}`);
  }

  return result;
};
