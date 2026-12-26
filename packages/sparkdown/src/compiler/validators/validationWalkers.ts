import type { RangeSet } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { evaluatedIn } from "../diagnostics/passWork";
import type { SparkdownAnnotation } from "../documents/SparkdownAnnotation";
import { TreeNodeView } from "../documents/TreeNodeView";
import { topLevelNodes } from "../syntax/cstTraversal";
import { LocalBindings } from "../syntax/localBinding";
import { bodyDeclarationsOf } from "../typecheck/bridge/bodyLocals";
import type { PassWork, Range } from "../types/diagnosticTypes";
import type { Outcome, StatementValidator } from "./contracts";
import {
  DistinctReads,
  distinct,
  type RecordedRead,
  type ValidationSession,
} from "./validationSession";

export interface ValidatedDocument {
  read(from: number, to: number): string;
  range(from: number, to: number): Range;
}

export type CollectFacts = (
  uri: string,
  from: number,
  facts: readonly (readonly [string, unknown])[],
) => void;

export interface PlacedMark {
  readonly mark: SparkdownAnnotation<unknown>;
  readonly from: number;
  readonly length: number;
  readonly rootIsLocal: boolean;
}

export interface ResultEntry {
  readonly length: number;
  readonly outcomes: readonly Outcome[];
  readonly reads: readonly RecordedRead[];
  readonly facts: readonly (readonly [string, unknown])[];
  readonly base?: number;
  readonly marks?: readonly PlacedMark[];
  rootIsLocal?: boolean;
  verifiedAt: number;
}

export const shiftOutcomes = (
  outcomes: readonly Outcome[],
  by: number,
): Outcome[] =>
  by === 0
    ? [...outcomes]
    : outcomes.map((outcome) => ({
        ...outcome,
        from: outcome.from + by,
        to: outcome.to + by,
      }));

const sameMarks = (
  kept: readonly PlacedMark[] | undefined,
  marks: readonly PlacedMark[],
): boolean =>
  kept !== undefined &&
  kept.length === marks.length &&
  kept.every(
    (item, i) =>
      item.mark === marks[i]!.mark &&
      item.from === marks[i]!.from &&
      item.length === marks[i]!.length &&
      item.rootIsLocal === marks[i]!.rootIsLocal,
  );

const bufferedStatements = new WeakMap<object, Map<number, string>>();

const structureOf = (nodes: Uint16Array, at: number): string => {
  const from = nodes[at + 1]!;
  let structure = "";
  for (let i = at; i < nodes[at + 3]!; i += 4) {
    structure += String.fromCharCode(
      nodes[i]!,
      nodes[i + 1]! - from,
      nodes[i + 2]! - from,
      nodes[i + 3]! - at,
    );
  }
  return structure;
};

const statementIdentity = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
): object | string | undefined => {
  if (node.tree) return node.tree;
  const internals = node as unknown as {
    context?: { buffer?: { buffer: Uint16Array } };
    index?: unknown;
  };
  const buffer = internals.context?.buffer;
  const index = internals.index;
  if (!buffer || typeof index !== "number") return undefined;
  let statements = bufferedStatements.get(buffer);
  if (!statements) {
    statements = new Map();
    bufferedStatements.set(buffer, statements);
  }
  let identity = statements.get(index);
  if (identity === undefined) {
    identity = structureOf(buffer.buffer, index) + read(node.from, node.to);
    statements.set(index, identity);
  }
  return identity;
};

export interface ValidatorWalkCallbacks {
  reusable(
    session: ValidationSession,
    entry: ResultEntry | undefined,
    length: number,
  ): entry is ResultEntry;
  evaluate(
    session: ValidationSession,
    validator: StatementValidator<any, any>,
    item: unknown,
    itemFrom: number,
    length: number,
  ): ResultEntry;
}

export interface WalkAnnotationsParams {
  readonly session: ValidationSession;
  readonly validator: StatementValidator<any, any>;
  readonly work: PassWork;
  readonly uri: string;
  readonly document: ValidatedDocument;
  readonly tree: Tree;
  readonly set: RangeSet<SparkdownAnnotation<unknown>>;
  readonly items: WeakMap<object, ResultEntry>;
  readonly previous: Map<unknown, ResultEntry> | undefined;
  readonly next: Map<unknown, ResultEntry>;
  readonly place: (outcomes: readonly Outcome[], offset: number) => void;
  readonly collectFacts: CollectFacts;
  readonly callbacks: ValidatorWalkCallbacks;
}

function evaluateStatementAnnotations(params: {
  node: SyntaxNode;
  found: readonly PlacedMark[];
  walk: WalkAnnotationsParams;
  itemEntry: (item: PlacedMark, statementFrom: number) => ResultEntry;
  collectItem: (entry: ResultEntry, itemFrom: number) => void;
}): void {
  const { node, found, walk, itemEntry, collectItem } = params;
  const { session, work, uri, items, previous, next, place, callbacks } = walk;
  const marks = found.map((item) => ({
    mark: item.mark,
    from: item.from - node.from,
    length: item.length,
    rootIsLocal: item.rootIsLocal,
  }));
  const key = marks[0]!.mark;
  const length = node.to - node.from;
  const kept = previous?.get(key) ?? next.get(key);
  if (
    kept &&
    sameMarks(kept.marks, marks) &&
    callbacks.reusable(session, kept, length)
  ) {
    work.reused += 1;
    next.set(key, kept);
    place(kept.outcomes, node.from);
    for (const item of found) {
      const entry = items.get(item.mark);
      if (entry) collectItem(entry, item.from);
    }
    return;
  }
  const outcomes: Outcome[] = [];
  const reads = new DistinctReads();
  const facts: (readonly [string, unknown])[] = [];
  let evaluated = false;
  for (const item of found) {
    const before = items.get(item.mark);
    const entry = itemEntry(item, node.from);
    evaluated ||= entry !== before;
    outcomes.push(...shiftOutcomes(entry.outcomes, item.from - node.from));
    reads.add(entry.reads);
    facts.push(...entry.facts);
    collectItem(entry, item.from);
  }
  if (evaluated) evaluatedIn(work, uri);
  else work.reused += 1;
  const entry: ResultEntry = {
    length,
    outcomes,
    reads: reads.list(),
    facts,
    marks,
    verifiedAt: -1,
  };
  session.markVerified(entry);
  next.set(key, entry);
  place(outcomes, node.from);
}

export function walkAnnotations(params: WalkAnnotationsParams): void {
  const {
    session,
    validator,
    work,
    uri,
    document,
    tree,
    set,
    items,
    place,
    collectFacts,
    callbacks,
  } = params;
  const collectItem = (entry: ResultEntry, itemFrom: number) =>
    collectFacts(uri, itemFrom - (entry.base ?? 0), entry.facts);
  const bindings = new LocalBindings(
    tree,
    (from, to) => document.read(from, to),
    bodyDeclarationsOf(tree, () => document.read(0, tree.length)),
  );
  const isRootLocal = (mark: SparkdownAnnotation<unknown>, from: number): boolean => {
    const offset = validator.offsetFromRoot?.(mark.type);
    return offset !== undefined && bindings.bindingOf(from - offset) !== null;
  };
  const cur = set.iter();
  const collect = (end: number): PlacedMark[] => {
    const found: PlacedMark[] = [];
    while (cur.value && cur.from < end) {
      found.push({
        mark: cur.value,
        from: cur.from,
        length: cur.to - cur.from,
        rootIsLocal: isRootLocal(cur.value, cur.from),
      });
      cur.next();
    }
    return found;
  };
  const itemEntry = (item: PlacedMark, statementFrom: number): ResultEntry => {
    const kept = items.get(item.mark);
    if (
      kept?.rootIsLocal === item.rootIsLocal &&
      callbacks.reusable(session, kept, item.length)
    ) {
      return kept;
    }
    const from = item.from - statementFrom;
    const written = document.read(item.from, item.from + item.length);
    const { rootIsLocal } = item;
    const entry = callbacks.evaluate(
      session,
      validator,
      { from, to: from + item.length, value: item.mark.type, written, rootIsLocal },
      from,
      item.length,
    );
    entry.rootIsLocal = rootIsLocal;
    items.set(item.mark, entry);
    return entry;
  };
  const evaluateBefore = (end: number) => {
    for (const item of collect(end)) {
      const kept = items.get(item.mark);
      const entry = itemEntry(item, item.from);
      if (entry === kept) work.reused += 1;
      else evaluatedIn(work, uri);
      place(entry.outcomes, item.from);
      collectItem(entry, item.from);
    }
  };
  for (const node of topLevelNodes(tree)) {
    evaluateBefore(node.from);
    const found = collect(node.to);
    if (found.length === 0) continue;
    evaluateStatementAnnotations({
      node,
      found,
      walk: params,
      itemEntry,
      collectItem,
    });
  }
  evaluateBefore(Number.POSITIVE_INFINITY);
}

export interface NodeValidatorState {
  readonly validator: StatementValidator<any, any>;
  readonly work: PassWork;
  readonly previous: Map<unknown, ResultEntry> | undefined;
  readonly next: Map<unknown, ResultEntry>;
  readonly place: (outcomes: readonly Outcome[], offset: number) => void;
  readonly collect: CollectFacts;
}

export function walkNodes(params: {
  session: ValidationSession;
  states: readonly NodeValidatorState[];
  uri: string;
  document: ValidatedDocument;
  tree: Tree;
  callbacks: ValidatorWalkCallbacks;
}): void {
  const { session, states, uri, document, tree, callbacks } = params;
  const read = (from: number, to: number) => document.read(from, to);
  for (const node of topLevelNodes(tree)) {
    const key = statementIdentity(node, read);
    const length = node.to - node.from;
    const rebuilt: {
      state: NodeValidatorState;
      outcomes: Outcome[];
      reads: RecordedRead[];
      facts: (readonly [string, unknown])[];
    }[] = [];
    for (const state of states) {
      const kept =
        key === undefined
          ? undefined
          : (state.previous?.get(key) ?? state.next.get(key));
      if (key !== undefined && callbacks.reusable(session, kept, length)) {
        state.work.reused += 1;
        state.next.set(key, kept);
        state.place(kept.outcomes, node.from);
        state.collect(uri, node.from, kept.facts);
      } else {
        evaluatedIn(state.work, uri);
        rebuilt.push({ state, outcomes: [], reads: [], facts: [] });
      }
    }
    if (rebuilt.length === 0) continue;
    evaluateStatementNodes(session, node, read, rebuilt, callbacks);
    for (const target of rebuilt) {
      const entry: ResultEntry = {
        length,
        outcomes: target.outcomes,
        reads: distinct(target.reads),
        facts: target.facts,
        verifiedAt: -1,
      };
      session.markVerified(entry);
      if (key !== undefined) target.state.next.set(key, entry);
      target.state.place(target.outcomes, node.from);
      target.state.collect(uri, node.from, target.facts);
    }
  }
}

function evaluateStatementNodes(
  session: ValidationSession,
  statement: SyntaxNode,
  read: (from: number, to: number) => string,
  rebuilt: readonly {
    state: NodeValidatorState;
    outcomes: Outcome[];
    reads: RecordedRead[];
    facts: (readonly [string, unknown])[];
  }[],
  callbacks: ValidatorWalkCallbacks,
): void {
  const byName = new Map<string, (typeof rebuilt)[number][]>();
  for (const target of rebuilt) {
    const items = target.state.validator.items as { nodes: readonly string[] };
    for (const name of items.nodes) {
      let targets = byName.get(name);
      if (!targets) {
        targets = [];
        byName.set(name, targets);
      }
      targets.push(target);
    }
  }
  const cursor = statement.cursor();
  let depth = 0;
  for (;;) {
    const targets = byName.get(cursor.name);
    if (targets) {
      const view = TreeNodeView.within(cursor.node, statement, depth, read);
      for (const target of targets) {
        const entry = callbacks.evaluate(
          session,
          target.state.validator,
          view,
          0,
          view.to - view.from,
        );
        target.outcomes.push(...entry.outcomes);
        target.reads.push(...entry.reads);
        target.facts.push(...entry.facts);
      }
    }
    if (cursor.firstChild()) {
      depth += 1;
      continue;
    }
    while (depth > 0 && !cursor.nextSibling()) {
      cursor.parent();
      depth -= 1;
    }
    if (depth === 0) break;
  }
}
