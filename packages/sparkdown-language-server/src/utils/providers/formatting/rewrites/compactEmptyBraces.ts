import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { type Rewrite } from "./rewrite";

const BRACE_BODIES = nodeNameSet(["LuauDefineBody", "LuauDefineBlock"]);

export function compactEmptyBraces({ document, tree, walk, edits }: Rewrite): void {
  tree.iterate({
    ...walk,
    enter: ({ name, node }) => {
      if (!BRACE_BODIES.has(name)) return;
      const begin = node.getChild(`${name}_begin`);
      const end = node.getChild(`${name}_end`);
      if (!begin || !end || end.to === end.from) return;
      const inner = document.read(begin.to, end.from);
      if (!inner.includes("\n") || inner.trim() !== "") return;
      edits.push({ from: begin.to, to: end.from }, "", "empty_block_compact");
    },
  });
}
