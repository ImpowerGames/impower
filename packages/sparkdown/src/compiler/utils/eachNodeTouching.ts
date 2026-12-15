import type { SyntaxNodeRef, Tree } from "@lezer/common";

export function eachNodeTouching(
  tree: Tree,
  from: number,
  to: number,
  enter: (nodeRef: SyntaxNodeRef) => boolean | void,
  leave?: (nodeRef: SyntaxNodeRef) => void,
): void {
  if (tree.length < from) return;
  const cursor = tree.cursor();
  for (;;) {
    let entered = cursor.from <= to && enter(cursor) !== false;
    if (entered && cursor.childAfter(from - 1)) continue;
    for (;;) {
      if (entered) leave?.(cursor);
      if (cursor.from <= to && cursor.nextSibling()) break;
      if (!cursor.parent()) return;
      entered = true;
    }
  }
}
