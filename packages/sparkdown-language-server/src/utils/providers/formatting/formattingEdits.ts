import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type Position, type Range, type TextEdit } from "vscode-languageserver";

export interface Span {
  from: number;
  to: number;
}

export interface FormattingEdit extends TextEdit {
  type: string;
}

export const isInRange = (
  document: SparkdownDocument,
  innerRange: Range,
  outerRange: Range | Position,
): boolean => {
  if ("start" in outerRange) {
    return (
      document.offsetAt(innerRange.start) >=
        document.offsetAt(outerRange.start) &&
      document.offsetAt(innerRange.end) <= document.offsetAt(outerRange.end)
    );
  }
  return document.offsetAt(innerRange.start) >= document.offsetAt(outerRange);
};

export const isWithin = (document: SparkdownDocument, { from, to }: Span, range: Range | Position | undefined): boolean =>
  !range || isInRange(document, document.range(from, to), range);

export class FormattingEdits {
  protected edits: FormattingEdit[] = [];

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly range: Range | Position | undefined,
  ) {}

  accepts(span: Span): boolean {
    return isWithin(this.document, span, this.range);
  }

  push({ from, to }: Span, newText: string, type: string): void {
    this.pushRange(this.document.range(from, to), newText, type);
  }

  pushRange(range: Range, newText: string, type: string): void {
    if (!this.range || isInRange(this.document, range, this.range)) this.edits.push({ range, newText, type });
  }

  dropFrom(offset: number): void {
    this.edits = this.edits.filter((edit) => this.document.offsetAt(edit.range.start) < offset);
  }

  inOrder(): FormattingEdit[] {
    return [...this.edits].sort(
      (a, b) => this.document.offsetAt(a.range.start) - this.document.offsetAt(b.range.start),
    );
  }
}
