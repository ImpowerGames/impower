import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { Tree } from "@lezer/common";
import { type FormattingEdits, type Span } from "../formattingEdits";

export interface Rewrite {
  document: SparkdownDocument;
  tree: Tree;
  walk: Partial<Span>;
  edits: FormattingEdits;
}
