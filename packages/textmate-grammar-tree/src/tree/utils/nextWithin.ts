import { type TreeCursor } from "@lezer/common";

export const nextWithin = (cursor: TreeCursor, depth: number): number => {
  if (cursor.firstChild()) {
    return depth + 1;
  }
  for (let level = depth; level > 0; level--) {
    if (cursor.nextSibling()) {
      return level;
    }
    cursor.parent();
  }
  return 0;
};
