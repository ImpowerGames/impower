import { findChildByName } from "@impower/sparkdown/src/compiler/syntax";
import { type Rewrite } from "./rewrite";

export function normalizeQuotes({ document, tree, walk, edits }: Rewrite): void {
  tree.iterate({
    ...walk,
    enter: ({ name, node }) => {
      if (name !== "LuauSingleQuotedString") return;
      const begin = findChildByName(node, `${name}_begin`);
      const content = findChildByName(node, `${name}_content`);
      const end = findChildByName(node, `${name}_end`);
      if (!begin || !content || !end) return;
      const text = document.read(content.from, content.to);
      if (text.includes('"') || text.includes("{")) return;
      if (document.read(end.from, end.from + 1) !== "'") return;
      edits.push({ from: node.from, to: end.from + 1 }, `"${text.split("\\'").join("'")}"`, "quote_normalize");
    },
  });
}
