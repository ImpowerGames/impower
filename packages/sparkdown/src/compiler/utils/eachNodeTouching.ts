import type { SyntaxNodeRef, Tree } from "@lezer/common";

export function eachNodeTouching(
  tree: Tree,
  from: number,
  to: number,
  enter: (nodeRef: SyntaxNodeRef) => boolean | void,
): void {
  if (tree.length < from) return;
  const cursor = tree.cursor();
  for (;;) {
    if (cursor.from <= to && enter(cursor) !== false && cursor.childAfter(from - 1)) continue;
    while (cursor.from > to || !cursor.nextSibling()) {
      if (!cursor.parent()) return;
    }
  }
}
