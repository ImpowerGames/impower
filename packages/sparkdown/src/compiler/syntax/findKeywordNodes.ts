import type { SyntaxNode, Tree } from "@lezer/common";
import type { PassWork, PassWorkRecorder } from "../types/diagnosticTypes";
import { TOP_LEVEL_BOUND, topLevelBounds, topLevelNodes } from "./cstTraversal";
import { keptBeforeEdit, treeMark, type TreeMark } from "./treeEdits";

const recordEvaluated = (work: PassWork, uri: string, rows: number): void => {
  work.evaluated += rows;
  work.evaluatedIn[uri] = (work.evaluatedIn[uri] ?? 0) + rows;
};

const patterns = new WeakMap<readonly string[], { pattern: RegExp; longest: number }>();

const wordsOf = (keywords: readonly string[]): { pattern: RegExp; longest: number } => {
  let words = patterns.get(keywords);
  if (!words) {
    words = {
      pattern: new RegExp(`\\b(?:${keywords.join("|")})\\b`, "g"),
      longest: Math.max(0, ...keywords.map((keyword) => keyword.length)),
    };
    patterns.set(keywords, words);
  }
  return words;
};

const keywordNodesWithin = (
  tree: Tree,
  text: string,
  keywords: readonly string[],
  matches: (node: SyntaxNode) => boolean,
  from: number,
  to: number,
): SyntaxNode[] => {
  const found = new Map<number, SyntaxNode>();
  const { pattern, longest } = wordsOf(keywords);
  const start = Math.max(0, from - 1);
  const end = Math.min(text.length, to + longest + 1);
  const region = start === 0 && end === text.length ? text : text.slice(start, end);
  for (const match of region.matchAll(pattern)) {
    const index = start + match.index;
    if (index < from) continue;
    if (index >= to) break;
    let outermost: SyntaxNode | undefined;
    for (let node: SyntaxNode | null = tree.resolve(index, 1); node; node = node.parent) {
      if (matches(node)) outermost = node;
    }
    if (outermost && !found.has(outermost.from)) found.set(outermost.from, outermost);
  }
  return [...found.values()].sort((a, b) => a.from - b.from);
};

export function findKeywordNodes(
  tree: Tree,
  text: string,
  keywords: readonly string[],
  matches: (node: SyntaxNode) => boolean,
): SyntaxNode[] {
  return keywordNodesWithin(tree, text, keywords, matches, 0, text.length);
}

export interface KeywordMatch<V> {
  readonly from: number;
  readonly to: number;
  readonly value: V;
}

const firstEndingAtOrAfter = (nodes: readonly SyntaxNode[], at: number): number => {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid]!.to < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const lastStartingAtOrBefore = (nodes: readonly SyntaxNode[], at: number): number => {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid]!.from <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
};

const bounds = new WeakMap<TreeMark, Int32Array>();

const sameNodeAt = (before: Int32Array, node: SyntaxNode, shift: number): boolean => {
  const from = node.from - shift;
  let lo = 0;
  let hi = before.length / TOP_LEVEL_BOUND;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before[mid * TOP_LEVEL_BOUND]! < from) lo = mid + 1;
    else hi = mid;
  }
  return (
    lo < before.length / TOP_LEVEL_BOUND &&
    before[lo * TOP_LEVEL_BOUND] === from &&
    before[lo * TOP_LEVEL_BOUND + 1] === node.to - shift &&
    before[lo * TOP_LEVEL_BOUND + 2] === node.type.id
  );
};

export class KeywordIndex<V> {
  protected readonly _kept = new WeakMap<TreeMark, readonly KeywordMatch<V>[]>();

  constructor(
    readonly name: string,
    readonly keywords: readonly string[],
  ) {}

  get(
    work: PassWorkRecorder,
    uri: string,
    tree: Tree,
    text: string,
    matches: (node: SyntaxNode) => boolean,
    valueOf: (node: SyntaxNode) => V,
  ): readonly KeywordMatch<V>[] {
    const entry = work.pass(this.name, "top-level nodes");
    const nodes = topLevelNodes(tree);
    const mark = treeMark(tree);
    const known = this._kept.get(mark);
    if (known) {
      entry.reused += nodes.length;
      return known;
    }
    const scan = (from: number, to: number) =>
      keywordNodesWithin(tree, text, this.keywords, matches, from, to).map(
        (node): KeywordMatch<V> => ({ from: node.from, to: node.to, value: valueOf(node) }),
      );
    const carried = keptBeforeEdit(tree, this._kept);
    let found: KeywordMatch<V>[] | undefined;
    if (carried) {
      const { edit } = carried;
      const first = firstEndingAtOrAfter(nodes, edit.from);
      const last = lastStartingAtOrBefore(nodes, edit.to);
      const head = nodes[first - 1];
      const tail = nodes[Math.max(last, first - 1) + 1];
      const before = bounds.get(carried.mark);
      if (before && (!head || sameNodeAt(before, head, 0)) && (!tail || sameNodeAt(before, tail, edit.shift))) {
        const from = head ? head.to : 0;
        const to = tail ? tail.from : text.length;
        const scanned = Math.max(0, last - first + 1);
        recordEvaluated(entry, uri, scanned);
        entry.reused += nodes.length - scanned;
        found = [];
        for (const match of carried.value) {
          if (match.from >= from) break;
          found.push(match);
        }
        found.push(...scan(from, to));
        if (tail) {
          const was = tail.from - edit.shift;
          for (const match of carried.value) {
            if (match.from >= was) {
              found.push({ from: match.from + edit.shift, to: match.to + edit.shift, value: match.value });
            }
          }
        }
      }
    }
    if (!found) {
      recordEvaluated(entry, uri, nodes.length);
      found = scan(0, text.length);
    }
    bounds.set(mark, topLevelBounds(tree));
    this._kept.set(mark, found);
    return found;
  }
}
