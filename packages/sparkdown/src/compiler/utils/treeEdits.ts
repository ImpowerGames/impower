import type { ChangedRange, Tree } from "@lezer/common";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";

export interface TreeEdit {
  from: number;
  to: number;
  shift: number;
}

interface NotedEdit extends TreeEdit {
  before: Tree;
}

const noted = new WeakMap<Tree, NotedEdit>();

const MAX_HOPS = 8;

export function noteTreeEdit(before: Tree | undefined, after: Tree, change: ChangedRange): void {
  const reparsed = after.prop(cachedCompilerProp);
  if (!before || before === after || reparsed?.reparsedFrom == null) return;
  noted.set(after, {
    before,
    from: Math.min(reparsed.reparsedFrom, change.fromB),
    to: Math.max(reparsed.reparsedTo ?? Number.POSITIVE_INFINITY, change.toB),
    shift: change.toB - change.toA,
  });
}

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

export function keptBeforeEdit<T>(
  after: Tree,
  kept: WeakMap<Tree, T>,
): { tree: Tree; value: T; edit: TreeEdit } | undefined {
  let edit: TreeEdit | undefined;
  let tree = after;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const step = noted.get(tree);
    if (!step) return undefined;
    edit = edit ? afterEdit(step, edit) : { from: step.from, to: step.to, shift: step.shift };
    const value = kept.get(step.before);
    if (value !== undefined) return { tree: step.before, value, edit };
    tree = step.before;
  }
  return undefined;
}
