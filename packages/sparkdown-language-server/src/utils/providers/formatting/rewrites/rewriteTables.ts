import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { closingBrace, isExplicitRuleName, oneLineTableBraces } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";
import { COMMENT_NODE_REGEX } from "../nodeReads";
import { type Rewrite } from "./rewrite";

export const isTable = (name: string): boolean => isExplicitRuleName(name, "LuauTable");

function endBeforeComments(tree: Tree, document: SparkdownDocument, from: number, to: number): number {
  let end = to;
  for (;;) {
    end = from + document.read(from, end).trimEnd().length;
    let comment: SyntaxNode | undefined;
    for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node && node.from >= from; node = node.parent) {
      if (COMMENT_NODE_REGEX.test(node.name)) comment = node;
    }
    if (!comment) return end;
    end = comment.from;
  }
}

export function rewriteTables({ document, tree, changes, nodes }: Rewrite): void {
  const read = (from: number, to: number) => document.read(from, to);
  for (const table of nodes) {
    if (read(table.from, table.from + 1) !== "{") continue;
    const contentFrom = table.from + 1;
    const contentTo = closingBrace(table, read);
    if (contentTo == null) continue;
    const content = read(contentFrom, contentTo);
    if (!content.trim()) continue;
    if (content.includes("\n")) {
      if (oneLineTableBraces(table, read)) {
        const textFrom = contentFrom + content.search(/\S/);
        const textTo = contentFrom + content.replace(/\s*,?\s*$/, "").length;
        changes.push({ from: contentFrom, to: textFrom }, " ");
        changes.push({ from: textTo, to: contentTo }, " ");
        continue;
      }
      const from = endBeforeComments(tree, document, contentFrom, contentTo);
      if (from === contentFrom || /[,;]/.test(read(from - 1, from))) continue;
      changes.push({ from, to: from }, ",");
      continue;
    }
    const text = content.trimEnd();
    if (!text.endsWith(",")) continue;
    const comma = contentFrom + text.length - 1;
    changes.push({ from: comma, to: comma + 1 }, "");
  }
}
