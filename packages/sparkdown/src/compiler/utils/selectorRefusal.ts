import type { LinkedNode, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import {
  type SelectorRefusal,
  type SparkleSelectorOptions,
  writeSparkleSelectorChecked,
} from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { structBlockKeyNode } from "./braceBlocks";

const KEY = "LuauStructBlockKey";

export const selectorRefusalAt = (
  stateNode: SyntaxNodeLike,
  read: (from: number, to: number) => string,
  colorScheme: SparkleSelectorOptions["colorScheme"] = "attribute",
  breakpoints: SparkleSelectorOptions["breakpoints"] = {},
): SelectorRefusal | undefined => {
  const stateName = stateNode as LinkedNode;
  let key: LinkedNode | null = stateName.parent;
  while (key && key.name !== KEY) {
    key = key.parent;
  }
  if (!key) {
    return undefined;
  }
  const ancestors: LinkedNode[] = [];
  for (let node: LinkedNode | null = key.parent; node; node = node.parent) {
    const owner = node.name === "LuauStructBlock" ? structBlockKeyNode(node) : null;
    if (owner && owner.from < key.from) {
      ancestors.push(owner);
    }
  }
  let afterCombinator = false;
  for (const ancestor of ancestors.reverse()) {
    afterCombinator = writeSparkleSelectorChecked(read(ancestor.from, ancestor.to), {
      breakpoints,
      colorScheme,
      afterCombinator,
    }).afterCombinator;
  }
  const { refusals } = writeSparkleSelectorChecked(read(key.from, key.to), {
    breakpoints,
    colorScheme,
    afterCombinator,
  });
  const from = stateName.from - 1 - key.from;
  const refusal = refusals.find((r) => r.from === from);
  return refusal && { ...refusal, from: key.from + refusal.from, to: key.from + refusal.to };
};
