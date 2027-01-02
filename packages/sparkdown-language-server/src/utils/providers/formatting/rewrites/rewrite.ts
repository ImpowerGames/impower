import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SyntaxNode, Tree } from "@lezer/common";
import { type FormattingEdits } from "../formattingEdits";

export interface Rewrite {
  document: SparkdownDocument;
  tree: Tree;
  edits: FormattingEdits;
  nodes: readonly SyntaxNode[];
}
