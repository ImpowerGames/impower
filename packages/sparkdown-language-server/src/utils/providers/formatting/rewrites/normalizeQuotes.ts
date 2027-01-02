import { findChildByName } from "@impower/sparkdown/src/compiler/syntax";
import { type Rewrite } from "./rewrite";

export const isSingleQuotedString = (name: string): boolean => name === "LuauSingleQuotedString";

export function normalizeQuotes({ document, edits, nodes }: Rewrite): void {
  for (const node of nodes) {
    const begin = findChildByName(node, `${node.name}_begin`);
    const content = findChildByName(node, `${node.name}_content`);
    const end = findChildByName(node, `${node.name}_end`);
    if (!begin || !content || !end) continue;
    const text = document.read(content.from, content.to);
    if (text.includes('"') || text.includes("{")) continue;
    if (document.read(end.from, end.from + 1) !== "'") continue;
    edits.push({ from: node.from, to: end.from + 1 }, `"${text.split("\\'").join("'")}"`, "quote_normalize");
  }
}
