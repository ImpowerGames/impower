import { nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { type Rewrite } from "./rewrite";

const BRACE_BODIES = nodeNameSet(["LuauDefineBody", "LuauDefineBlock"]);

export const isBraceBody = (name: string): boolean => BRACE_BODIES.has(name);

export function compactEmptyBraces({ document, edits, nodes }: Rewrite): void {
  for (const node of nodes) {
    const begin = node.getChild(`${node.name}_begin`);
    const end = node.getChild(`${node.name}_end`);
    if (!begin || !end || end.to === end.from) continue;
    const inner = document.read(begin.to, end.from);
    if (!inner.includes("\n") || inner.trim() !== "") continue;
    edits.push({ from: begin.to, to: end.from }, "", "empty_block_compact");
  }
}
