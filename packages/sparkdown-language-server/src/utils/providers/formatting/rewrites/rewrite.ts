import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type Position, type Range } from "vscode-languageserver";
import { isWithin, type Span } from "../formattingEdits";
import { type TextChange } from "../textChanges";

export class RewriteChanges {
  protected readonly changes: TextChange[] = [];

  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly range: Range | Position | undefined,
  ) {}

  accepts(span: Span): boolean {
    return isWithin(this.document, span, this.range);
  }

  push(span: Span, insert: string): void {
    if (this.accepts(span) && this.document.read(span.from, span.to) !== insert) {
      this.changes.push({ ...span, insert });
    }
  }

  inOrder(): TextChange[] {
    return [...this.changes].sort((a, b) => a.from - b.from || a.to - b.to);
  }
}

export interface Rewrite {
  document: SparkdownDocument;
  tree: Tree;
  changes: RewriteChanges;
  nodes: readonly SyntaxNode[];
}
