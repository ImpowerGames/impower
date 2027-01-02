import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { closingBrace, isExplicitRuleName, oneLineTableBraces } from "@impower/sparkdown/src/compiler/syntax";
import { type SyntaxNode, Tree } from "@lezer/common";
import { COMMENT_NODE_REGEX } from "../nodeReads";
import { type JoinedHeader } from "./joinHeaders";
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

function readWithHeadersJoined(
  document: SparkdownDocument,
  headers: readonly JoinedHeader[],
  from: number,
  to: number,
): string {
  let text = document.read(from, to);
  for (const header of headers) {
    if (!header.oneLine || header.from < from || header.to > to) continue;
    const start = header.from - from;
    const end = header.to - from;
    text = text.slice(0, start) + text.slice(start, end).replace(/[\r\n]/g, " ") + text.slice(end);
  }
  return text;
}

export function rewriteTables(
  { document, tree, edits, nodes }: Rewrite,
  joinedHeaders: readonly JoinedHeader[],
): void {
  const read = (from: number, to: number) => document.read(from, to);
  const readJoined = (from: number, to: number) => readWithHeadersJoined(document, joinedHeaders, from, to);
  for (const table of nodes) {
    if (read(table.from, table.from + 1) !== "{") continue;
    const contentFrom = table.from + 1;
    const contentTo = closingBrace(table, read);
    if (contentTo == null) continue;
    const content = read(contentFrom, contentTo);
    if (!content.trim()) continue;
    if (content.includes("\n")) {
      if (oneLineTableBraces(table, readJoined)) {
        const textFrom = contentFrom + content.search(/\S/);
        const textTo = contentFrom + content.replace(/\s*,?\s*$/, "").length;
        edits.push({ from: contentFrom, to: textFrom }, " ", "table_join");
        edits.push({ from: textTo, to: contentTo }, " ", "table_join");
        continue;
      }
      const from = endBeforeComments(tree, document, contentFrom, contentTo);
      if (from === contentFrom || /[,;]/.test(read(from - 1, from))) continue;
      const to = from + read(from, contentTo).search(/\S|[\r\n]|$/);
      const commentFollows = to < contentTo && /\S/.test(read(to, to + 1));
      edits.push({ from, to }, commentFollows ? ", " : ",", "trailing_comma_insert");
      continue;
    }
    const text = content.trimEnd();
    if (!text.endsWith(",")) continue;
    edits.push(
      { from: contentFrom + text.slice(0, -1).trimEnd().length, to: contentTo },
      oneLineTableBraces(table, read) ? " " : "",
      "trailing_comma_delete",
    );
  }
}
