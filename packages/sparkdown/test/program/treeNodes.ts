import type { Tree } from "@lezer/common";

export function treeNodes(tree: Tree): string[] {
  const nodes: string[] = [];
  let depth = 0;
  tree.iterate({
    enter(node) {
      nodes.push(`${" ".repeat(depth++)}${node.name} ${node.from}-${node.to}`);
    },
    leave() {
      depth--;
    },
  });
  return nodes;
}
