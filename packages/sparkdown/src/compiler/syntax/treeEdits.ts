import type { ChangedRange, SyntaxNode, Tree } from "@lezer/common";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { flowBlockHolding, statementsFrom } from "./cstTraversal";
import { sameNodes } from "./sameNodes";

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

const MAX_HOPS = 8;

export const treeMark = (tree: Tree): TreeMark => {
  let mark = marks.get(tree);
  if (!mark) {
    mark = {};
    marks.set(tree, mark);
  }
  return mark;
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

export interface ChangedSpan {
  readonly from: number;
  readonly to: number | undefined;
}

const changedSpans = new WeakMap<Tree, ChangedSpan>();

const inFlow = (statement: SyntaxNode | void | null): boolean => !!statement && flowBlockHolding(statement) !== null;

const changedStart = (before: Tree, after: Tree, reparsedFrom: number, editedFrom: number): number => {
  if (reparsedFrom === 0) return reparsedFrom;
  const old = statementsFrom(before, reparsedFrom + 1);
  let last: SyntaxNode | null = null;
  for (const statement of statementsFrom(after, reparsedFrom + 1)) {
    if (statement.to >= editedFrom) break;
    const was = old.next().value;
    if (!was || !sameNodes(was, statement)) break;
    last = statement;
  }
  return last && inFlow(last) ? Math.max(reparsedFrom, last.from) : reparsedFrom;
};

const changedEnd = (before: Tree, after: Tree, reparsedTo: number | undefined, change: ChangedRange): number | undefined => {
  const shift = change.toB - change.toA;
  const old = statementsFrom(before, change.toA);
  let was = old.next().value;
  let end: SyntaxNode | null = null;
  let wasInFlow = false;
  let onNewLine = false;
  for (const statement of statementsFrom(after, change.toB)) {
    if (statement.from >= (reparsedTo ?? after.length)) break;
    if (statement.from > change.toB) {
      while (was && was.from + shift < statement.from) was = old.next().value;
      if (!was || !sameNodes(was, statement, shift)) end = null;
      else if (!end && onNewLine) {
        end = statement;
        wasInFlow = inFlow(was);
      }
    }
    onNewLine = statement.name === "Newline";
  }
  return end && (wasInFlow || inFlow(end)) ? end.from : reparsedTo;
};

export const changedSpan = (tree: Tree): ChangedSpan | undefined => {
  const kept = changedSpans.get(tree);
  if (kept) return kept;
  const reparsed = tree.prop(cachedCompilerProp);
  return reparsed?.reparsedFrom == null ? undefined : { from: reparsed.reparsedFrom, to: reparsed.reparsedTo };
};

export function noteTreeEdit(before: Tree | undefined, after: Tree, change: ChangedRange): void {
  const reparsed = after.prop(cachedCompilerProp);
  if (!before || before === after || reparsed?.reparsedFrom == null) return;
  const span: ChangedSpan = {
    from: changedStart(before, after, reparsed.reparsedFrom, change.fromB),
    to: changedEnd(before, after, reparsed.reparsedTo, change),
  };
  changedSpans.set(after, span);
  const edit: TreeEdit = {
    from: Math.min(span.from, change.fromB),
    to: Math.max(span.to ?? Number.POSITIVE_INFINITY, change.toB),
    shift: change.toB - change.toA,
  };
  const earlier = (hops.get(before) ?? []).slice(0, MAX_HOPS - 1);
  hops.set(after, [
    { mark: treeMark(before), edit },
    ...earlier.map((hop) => ({ mark: hop.mark, edit: afterEdit(hop.edit, edit) })),
  ]);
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
