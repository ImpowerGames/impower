import type { LinkedNode, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  type SelectorRefusal,
  type SparkleSelectorOptions,
  writeSparkleSelectorChecked,
} from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { structBlockKeyNode } from "./braceBlocks";
import { configDefineKindAround } from "./defineParts";
import { findChildByName } from "./findChildByName";

const KEYS: ReadonlySet<string> = new Set(["LuauStructBlockKey", "LuauDefineParenKeyText"]);

const ownerKey = (node: LinkedNode): LinkedNode | null => {
  if (node.name === "LuauStructBlock") return structBlockKeyNode(node);
  if (node.name !== "LuauDefineBlockAssignment") return null;
  const begin = findChildByName(node, "LuauDefineBlockAssignment_begin");
  return begin ? (getDescendent("LuauDefineParenKeyText", begin) ?? null) : null;
};

export const inPlainDefineKey = (node: SyntaxNodeLike, read: (from: number, to: number) => string): boolean => {
  for (let key = node.parent; key; key = key.parent) {
    if (key.name === "LuauDefineParenKeyText") return !configDefineKindAround(key, read);
    if (KEYS.has(key.name)) return false;
  }
  return false;
};

export const selectorRefusalAt = (
  stateNode: SyntaxNodeLike,
  read: (from: number, to: number) => string,
  colorScheme: SparkleSelectorOptions["colorScheme"] = "attribute",
  breakpoints: SparkleSelectorOptions["breakpoints"] = {},
): SelectorRefusal | undefined => {
  const stateName = stateNode as LinkedNode;
  let key: LinkedNode | null = stateName.parent;
  while (key && !KEYS.has(key.name)) {
    key = key.parent;
  }
  if (!key) {
    return undefined;
  }
  if (inPlainDefineKey(stateName, read)) {
    return undefined;
  }
  const ancestors: LinkedNode[] = [];
  for (let node: LinkedNode | null = key.parent; node; node = node.parent) {
    const owner = ownerKey(node);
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
