import { memoOf } from "../../../inkjs/compiler/Parser/ParsedHierarchy/MemoizedStatement";
import type { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import type { LowerContext, LoweringRead } from "../context";
import type { StatementReading } from "../luau/statementReading";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";
import type { CompiledBlock } from "../types";
import { holdsCheckedBlock } from "../validation/validateBlockEnds";
import {
  MEMO_TRIVIA,
  type PlacedObject,
  type SparkdownNode,
  ancestorsOf,
  eachStatement,
  holdersInto,
  keyAt,
  memoKey,
  namesOf,
  placeInOrder,
  previewKept,
  rememberPending,
  shiftedDiagnostic,
  standInFor,
} from "./memoStandIns";
import {
  type MemoLoweringRead,
  type MemoOwner,
  type MemoStats,
  type PendingMemo,
  type StatementMemoEntry,
  type StatementMemoHost,
} from "./memoTypes";
import {
  rawContext,
  readsHold,
  recordLowering,
  type ContextRead,
} from "./recordingContext";
import {
  closeStatement,
  openStatement,
  type BodyShape,
  type StatementShape,
} from "./statementShape";

export interface StatementMemoSessionOptions {
  readonly host: StatementMemoHost;
  readonly lookup: ReadonlyMap<string, StatementMemoEntry>;
  readonly before: (pos: number) => number;
  readonly rebuilt: { from: number; to: number } | null;
  readonly stats: MemoStats;
  readonly used: Set<StatementMemoEntry>;
  readonly askAgain: (
    kind: LoweringRead["kind"],
    node: string,
    from: number,
  ) => string | undefined;
  readonly unchanged?: (from: number, to: number) => boolean;
}

const enclosingCut = (node: SparkdownNode, ctx: LowerContext): number | undefined => {
  const text = ctx.documentText?.();
  return text === undefined ? undefined : enclosingUnclosedIslandEnd(node, text);
};

const cutKey = (cut: number | undefined, from: number, to: number): string =>
  cut === undefined ? "" : cut < to ? String(cut - from) : "after";

export class StatementMemoSession {
  readonly served: ParsedObject[] = [];
  protected readonly host: StatementMemoHost;
  protected readonly lookup: ReadonlyMap<string, StatementMemoEntry>;
  protected readonly before: (pos: number) => number;
  protected readonly rebuilt: { from: number; to: number } | null;
  protected readonly stats: MemoStats;
  protected readonly used: Set<StatementMemoEntry>;
  protected readonly askAgain: (
    kind: LoweringRead["kind"],
    node: string,
    from: number,
  ) => string | undefined;
  protected readonly unchanged: (from: number, to: number) => boolean;
  protected _pending: PendingMemo[] = [];
  protected _withoutBlocks = new Map<number, string>();
  protected _declined = new Set<StatementMemoEntry>();
  protected _placed?: Map<number, StatementMemoEntry | null>;

  constructor(options: StatementMemoSessionOptions) {
    this.host = options.host;
    this.lookup = options.lookup;
    this.before = options.before;
    this.rebuilt = options.rebuilt;
    this.stats = options.stats;
    this.used = options.used;
    this.askAgain = options.askAgain;
    this.unchanged = options.unchanged ?? (() => false);
  }

  syntaxOf(node: SparkdownNode, ctx: LowerContext, to = node.to, reading?: StatementReading): string {
    return [
      namesOf(node, to),
      ancestorsOf(node),
      ctx.characterNumber(node.from),
      reading ? `${reading.places}:${reading.bindings}` : "",
      cutKey(enclosingCut(node, ctx), node.from, to),
      ctx.read(node.from, to),
    ].join("\u0000");
  }

  carry(
    nodes: readonly SparkdownNode[],
    from: number,
    eligible: (at: number) => boolean,
    owned: LowerContext,
    body: BodyShape,
    into: ParsedObject[],
  ): number {
    const first = nodes[from];
    if (!first || this.lookup.size === 0 || !this.host.enabled || !this.host.serving) {
      return 0;
    }
    const ctx = rawContext(owned);
    if (ctx.inChoosePreamble === true) {
      return 0;
    }
    let ancestors: string | undefined;
    let cut: number | undefined;
    let at = from;
    while (at < nodes.length && eligible(at)) {
      const node = nodes[at]!;
      if (!MEMO_TRIVIA.has(node.name)) {
        if (ancestors === undefined) {
          ancestors = ancestorsOf(first);
          cut = enclosingCut(first, ctx);
        }
        const statement = this.carryOne(node, ancestors, cut, owned, ctx, body);
        if (!statement) {
          break;
        }
        into.push(statement);
      }
      at += 1;
    }
    return at - from;
  }

  protected carryOne(
    node: SparkdownNode,
    ancestors: string,
    cut: number | undefined,
    owned: LowerContext,
    ctx: LowerContext,
    body: BodyShape,
  ): ParsedObject | undefined {
    const column = ctx.characterNumber(node.from);
    if (!this.unchanged(Math.max(0, node.from - column - 1), node.to)) {
      return undefined;
    }
    const entry = this.placed().get(this.before(node.from));
    if (
      !entry ||
      entry.blockDiagnostics.length > 0 ||
      this.used.has(entry) ||
      entry.stale ||
      !this.servable(node, node.to, ctx) ||
      !this.host.usable(entry)
    ) {
      return undefined;
    }
    if (
      entry.syntax !==
      `${namesOf(node, node.to)}\u0000${ancestors}\u0000${column}\u0000\u0000${cutKey(cut, node.from, node.to)}\u0000${ctx.read(node.from, node.to)}`
    ) {
      return undefined;
    }
    const shape = openStatement(owned, node);
    if (!this.holds(entry, node, ctx, shape)) {
      const stack = owned.statementStack!;
      if (stack[stack.length - 1] === shape) {
        stack.pop();
      }
      return undefined;
    }
    this.used.add(entry);
    const served = this.stats.served;
    const statement = this.serve(entry, node, node.to, ctx, shape).content![0]!;
    this.stats.carried += this.stats.served - served;
    closeStatement(owned, shape, body, node, [statement], 0);
    return statement;
  }

  protected placed(): Map<number, StatementMemoEntry | null> {
    if (!this._placed) {
      this._placed = new Map();
      for (const [key, entry] of this.lookup) {
        const at = Number(key.slice(key.lastIndexOf("\u0001") + 1));
        this._placed.set(at, this._placed.has(at) ? null : entry);
      }
    }
    return this._placed;
  }

  lowerStatement(
    node: SparkdownNode,
    owned: LowerContext,
    shape: StatementShape,
    lower: (ctx: LowerContext) => CompiledBlock | undefined,
    to = node.to,
    reading?: StatementReading,
  ): CompiledBlock | undefined {
    if (MEMO_TRIVIA.has(node.name) || node.name === "Run") {
      return lower(owned);
    }
    const ctx = rawContext(owned);
    const syntax = this.syntaxOf(node, ctx, to, reading);
    const entry = this.find(syntax, node, to, ctx, shape);
    if (entry) {
      return this.serve(entry, node, to, ctx, shape);
    }
    const pushedBefore = ctx.diagnostics?.length ?? 0;
    const pendingBefore = this._pending.length;
    const { ctx: recorded, finish } = recordLowering(ctx, node.from, to);
    const block = lower(recorded);
    if (block?.content?.length) {
      this.stats.lowered += 1;
      this.stats.loweredAt.push(node.from);
    }
    const recording = finish();
    const inside =
      shape.bodies.length > 0
        ? this.inside(node, ctx, shape, this._pending.slice(pendingBefore))
        : undefined;
    shape.reads.recorded = JSON.stringify([
      reading?.bindings ?? "",
      ...recording.reads.map((read) => JSON.stringify(read)).sort(),
    ]);
    this._pending.push({
      shape,
      syntax,
      recording,
      block,
      from: node.from,
      line: ctx.lineNumber(node.from),
      endLine: ctx.lineNumber(to),
      holdsBlock: to !== node.to || holdsCheckedBlock(node),
      pushed: inside ? (ctx.diagnostics ?? []).slice(pushedBefore) : undefined,
      nested: inside?.reads,
      nestedLoweringReads: inside?.loweringReads,
    });
    return block;
  }

  protected inside(
    node: SparkdownNode,
    ctx: LowerContext,
    shape: StatementShape,
    pending: readonly PendingMemo[],
  ):
    | { reads: { at: number; reads: ContextRead[] }[]; loweringReads: MemoLoweringRead[] }
    | undefined {
    const byShape = new Map(pending.map((p) => [p.shape, p]));
    const base = node.from - shape.from;
    const reads: { at: number; reads: ContextRead[] }[] = [];
    const loweringReads: MemoLoweringRead[] = [];
    const covered = new Set<StatementShape>();
    let known = true;
    const callable = new Map(shape.reads.callable);
    const defineType = new Map(shape.reads.defineType);
    eachStatement(shape, (statement) => {
      if (covered.has(statement)) {
        return;
      }
      const lowered = byShape.get(statement);
      const served = !lowered && memoOf(statement.objects[0]) ? statement.memo : undefined;
      if (!lowered && !served) {
        known = false;
        return;
      }
      const from = lowered ? lowered.from : base + statement.from;
      const own = lowered ? lowered.recording.reads : served!.reads;
      reads.push({
        at: from - node.from,
        reads: own.filter((read) => readsHold(ctx, from, [read])),
      });
      if (lowered) {
        for (const read of lowered.recording.loweringReads) {
          loweringReads.push({
            kind: read.kind,
            value: read.value,
            node: read.node,
            at: read.from - node.from,
          });
        }
        for (const read of lowered.nestedLoweringReads ?? []) {
          loweringReads.push({ ...read, at: from - node.from + read.at });
        }
        for (const nested of lowered.nested ?? []) {
          const at = from + nested.at;
          reads.push({
            at: at - node.from,
            reads: nested.reads.filter((read) => readsHold(ctx, at, [read])),
          });
        }
        if (lowered.nested) {
          eachStatement(statement, (inner) => covered.add(inner));
        }
      } else {
        for (const read of served!.loweringReads) {
          loweringReads.push({ ...read, at: from - node.from + read.at });
        }
        for (const nested of served!.owner?.reads ?? []) {
          const at = from + nested.at;
          reads.push({
            at: at - node.from,
            reads: nested.reads.filter((read) => readsHold(ctx, at, [read])),
          });
        }
        eachStatement(statement, (inner) => covered.add(inner));
      }
    });
    shape.reads.callable = callable;
    shape.reads.defineType = defineType;
    return known ? { reads, loweringReads } : undefined;
  }

  servedWithoutBlocks(node: SparkdownNode): boolean {
    return this._withoutBlocks.get(node.from) === `${node.name}:${node.to}`;
  }

  protected servable(node: SparkdownNode, to: number, ctx: LowerContext): boolean {
    if (ctx.inChoosePreamble === true) {
      return false;
    }
    const rebuilt = this.rebuilt;
    return !rebuilt || to <= rebuilt.from || node.from > rebuilt.to;
  }

  protected find(
    syntax: string,
    node: SparkdownNode,
    to: number,
    ctx: LowerContext,
    shape: StatementShape,
  ): StatementMemoEntry | undefined {
    if (!this.host.enabled || !this.host.serving || !this.servable(node, to, ctx)) {
      return undefined;
    }
    const entry = this.lookup.get(memoKey(syntax, this.before(node.from)));
    if (!entry || this.used.has(entry)) {
      return undefined;
    }
    this.used.add(entry);
    this._declined.add(entry);
    if (entry.stale || !this.host.usable(entry)) {
      return undefined;
    }
    const callable = new Map(shape.reads.callable);
    const defineType = new Map(shape.reads.defineType);
    if (!this.holds(entry, node, ctx, shape)) {
      shape.reads.callable = callable;
      shape.reads.defineType = defineType;
      return undefined;
    }
    return entry;
  }

  protected holds(
    entry: StatementMemoEntry,
    node: SparkdownNode,
    ctx: LowerContext,
    shape: StatementShape,
  ): boolean {
    const holds =
      readsHold(ctx, node.from, entry.reads) &&
      entry.loweringReads.every(
        (read) => this.askAgain(read.kind, read.node, node.from + read.at) === read.value,
      );
    if (!holds || (entry.owner && !this.insideHolds(entry.owner, node, ctx, shape))) {
      return false;
    }
    for (const read of entry.loweringReads) {
      ctx.recordRead?.({
        kind: read.kind,
        value: read.value,
        node: read.node,
        from: node.from + read.at,
      });
    }
    return true;
  }

  protected insideHolds(
    owner: MemoOwner,
    node: SparkdownNode,
    ctx: LowerContext,
    shape: StatementShape,
  ): boolean {
    if (owner.descendants.some((entry) => entry.stale || !this.host.usable(entry))) {
      return false;
    }
    const callable = new Map(shape.reads.callable);
    const defineType = new Map(shape.reads.defineType);
    const holds = owner.reads.every(({ at, reads }) => readsHold(ctx, node.from + at, reads));
    shape.reads.callable = callable;
    shape.reads.defineType = defineType;
    return holds;
  }

  protected bodiesOf(
    owner: MemoOwner,
    start: number,
    base: number,
    ctx: LowerContext,
    placed: ParsedObject[],
    items: PlacedObject[] | null,
  ): StatementShape["bodies"] {
    return owner.bodies.map((body) => ({
      headStart: start + body.headStart,
      headEnd: start + body.headEnd,
      nextStart: start + body.nextStart,
      statements: body.statements.map((nested): StatementShape => {
        const from = start + nested.from;
        const to = base + start + nested.to;
        const statement = standInFor(nested.entry, base + from, to, ctx);
        placed.push(statement);
        this.used.add(nested.entry);
        if (items) {
          items.push({ key: keyAt(base + from, 1, ctx), obj: statement });
          if (nested.entry.owner) {
            holdersInto(nested.entry.owner, base + from, to, statement, ctx, items);
          }
        }
        return {
          node: nested.node,
          from,
          to: start + nested.to,
          objects: [statement],
          bodies: nested.entry.owner
            ? this.bodiesOf(nested.entry.owner, from, base, ctx, placed, items)
            : [],
          reads: {
            callable: new Map(),
            defineType: new Map(),
            other: [...nested.entry.own.other],
            context: nested.entry.own.context,
            recorded: nested.entry.own.recorded,
          },
          memo: nested.entry,
        };
      }),
    }));
  }

  protected serve(
    entry: StatementMemoEntry,
    node: SparkdownNode,
    to: number,
    ctx: LowerContext,
    shape: StatementShape,
  ): CompiledBlock {
    this._declined.delete(entry);
    const statement = standInFor(entry, node.from, to, ctx);
    if (!entry.holdsBlock && to === node.to) {
      this._withoutBlocks.set(node.from, `${node.name}:${node.to}`);
    }
    shape.memo = entry;
    shape.reads.other = [...entry.own.other];
    shape.reads.context = entry.own.context;
    shape.reads.recorded = entry.own.recorded;
    if (entry.owner) {
      const placed: ParsedObject[] = [];
      const items: PlacedObject[] | null = [entry, ...entry.owner.descendants].some(
        ({ owner }) => !!owner && (owner.holders.length > 0 || owner.scoped),
      )
        ? []
        : null;
      if (items) {
        holdersInto(entry.owner, node.from, to, statement, ctx, items);
      }
      shape.bodies = this.bodiesOf(
        entry.owner,
        shape.from,
        node.from - shape.from,
        ctx,
        placed,
        items,
      );
      statement.AddContent(items ? placeInOrder(items) : placed);
      this.served.push(...placed);
      this.stats.served += placed.length;
    }
    const line = ctx.lineNumber(node.from);
    for (const { diagnostic } of entry.diagnostics) {
      ctx.diagnostics?.push(shiftedDiagnostic(diagnostic, line));
    }
    this.served.push(statement);
    this.stats.served += 1;
    return entry.blockDiagnostics.length > 0
      ? {
          content: [statement],
          diagnostics: entry.blockDiagnostics.map(({ diagnostic }) =>
            shiftedDiagnostic(diagnostic, line),
          ),
        }
      : { content: [statement] };
  }

  finish(top: StatementShape): boolean {
    const inBodies = new Set<StatementShape>();
    eachStatement(top, (statement) => inBodies.add(statement));
    const servedShapes = new Set<StatementShape>();
    eachStatement(top, (statement) => {
      if (memoOf(statement.objects[0])) {
        servedShapes.add(statement);
      }
    });
    if (servedShapes.size !== this.served.length) {
      return false;
    }
    if (this.host.provisional) {
      this.keepPrevious();
    }
    for (const pending of this._pending) {
      const entry = rememberPending(pending, inBodies);
      if (entry) {
        pending.shape.memo = entry;
      }
    }
    this._pending = [];
    return true;
  }

  protected keepPrevious(): void {
    const taken = (entry: StatementMemoEntry) =>
      this.used.has(entry) && !this._declined.has(entry);
    for (const pending of this._pending) {
      const place = this.before(pending.from);
      const previous =
        this.lookup.get(memoKey(pending.syntax, place)) ?? this.placed().get(place);
      if (previous && previous.complete && !previous.stale && !taken(previous)) {
        previewKept.set(pending.shape, previous);
      }
    }
  }
}
