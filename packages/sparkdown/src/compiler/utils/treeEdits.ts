import type { ChangedRange, Tree } from "@lezer/common";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";

export interface TreeEdit {
  from: number;
  to: number;
  shift: number;
}

export type TreeMark = object;

interface Hop {
  readonly mark: TreeMark;
  readonly edit: TreeEdit;
}

const marks = new WeakMap<Tree, TreeMark>();
const hops = new WeakMap<Tree, readonly Hop[]>();
const settled = new WeakSet<TreeMark>();

const MAX_HOPS = 8;

export const treeMark = (tree: Tree): TreeMark => {
  let mark = marks.get(tree);
  if (!mark) {
    mark = {};
    marks.set(tree, mark);
  }
  return mark;
};

export const settleTree = (tree: Tree): void => {
  settled.add(treeMark(tree));
};

const afterEdit = (earlier: TreeEdit, later: TreeEdit): TreeEdit => {
  const laterEnd = later.to - later.shift;
  const start = earlier.from <= later.from ? earlier.from : earlier.from >= laterEnd ? earlier.from + later.shift : later.from;
  const end = earlier.to <= later.from ? earlier.to : earlier.to >= laterEnd ? earlier.to + later.shift : later.to;
  return {
    from: Math.min(start, later.from),
    to: Math.max(end, later.to),
    shift: earlier.shift + later.shift,
  };
};

export function noteTreeEdit(before: Tree | undefined, after: Tree, change: ChangedRange): void {
  const reparsed = after.prop(cachedCompilerProp);
  if (!before || before === after || reparsed?.reparsedFrom == null) return;
  const edit: TreeEdit = {
    from: Math.min(reparsed.reparsedFrom, change.fromB),
    to: Math.max(reparsed.reparsedTo ?? Number.POSITIVE_INFINITY, change.toB),
    shift: change.toB - change.toA,
  };
  const mark = treeMark(before);
  const earlier = settled.has(mark) ? [] : (hops.get(before) ?? []).slice(0, MAX_HOPS - 1);
  hops.set(after, [{ mark, edit }, ...earlier.map((hop) => ({ mark: hop.mark, edit: afterEdit(hop.edit, edit) }))]);
}

export function keptBeforeEdit<T>(
  after: Tree,
  kept: WeakMap<TreeMark, T>,
): { mark: TreeMark; value: T; edit: TreeEdit } | undefined {
  for (const { mark, edit } of hops.get(after) ?? []) {
    const value = kept.get(mark);
    if (value !== undefined) return { mark, value, edit };
  }
  return undefined;
}
