import type { SyntaxNode, Tree } from "@lezer/common";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { type BodyDeclarations, LocalBindings } from "../../syntax/localBinding";
import { LOOPS, REPEAT_LOOPS } from "../../syntax/storyBlocks";
import { changedSpan } from "../../syntax/treeEdits";
import { GLOBAL_PLACE, placeOfDepth, placeOfDepths } from "../../../program/localPlaces";
import { placeParts, readParts, rereadParts, type Part, type PlacedPart } from "./bodyLocalParts";
import { lineIndexFor, type LuauDocumentCache } from "./luauDocumentCache";
import type { ChooseEntry, ScopeEntry } from "./statementScopes";

export const LOCAL_BY_NAME = "only";

export const LOCAL_OUT_OF_SCOPE = "none";

export const LOCAL_MAYBE = "maybe";

export type BindingPaths = "none" | "some" | "every";

interface Range {
  from: number;
  to: number;
}

interface Block {
  readonly outer: Block | null;
}

interface Declaration {
  name: string;
  at: number;
  parameter: boolean;
  block: Block | null;
  visibleFrom: number;
  to: number;
  throughCondition: boolean;
  hidden: readonly Range[];
  certainTo: number;
  boundTo: number;
}

interface Reach {
  block: Block | null;
  to: number;
  throughCondition: boolean;
  hidden: readonly Range[];
  certainTo: number;
  boundTo: number;
  pending: readonly Range[];
}

const EVERYWHERE = Number.POSITIVE_INFINITY;

const FLOW_REACH: Reach = {
  block: null,
  to: EVERYWHERE,
  throughCondition: false,
  hidden: [],
  certainTo: EVERYWHERE,
  boundTo: EVERYWHERE,
  pending: [],
};

interface PlacedDeclaration {
  slot: number;
  flow: number;
  declaration: Declaration;
}

interface Flow {
  slot: number;
  endSlot: number;
  parent: number;
}

interface PlacedLabel {
  slot: number;
  flow: number;
  at: number;
}

interface PlacedLoop extends Range {
  slot: number;
}

interface DeclaredPlace {
  readonly depth: number;
  readonly hides: number;
}

interface LocalsIndex {
  declarations: Map<string, PlacedDeclaration[]>;
  places: Map<string, readonly DeclaredPlace[]>;
  flows: Flow[];
  labels: PlacedLabel[];
  loops: PlacedLoop[];
}

const tables = new WeakMap<Tree, BodyLocals>();

export function bodyLocalsOf(tree: Tree, documentText: () => string, cache?: LuauDocumentCache): BodyLocals {
  let table = tables.get(tree);
  if (!table) {
    const text = documentText();
    table = new BodyLocals(readParts(topLevelNodes(tree), text, lineIndexFor(text, cache)));
    tables.set(tree, table);
  }
  return table;
}

export function bodyDeclarationsOf(tree: Tree, documentText: () => string, cache?: LuauDocumentCache): BodyDeclarations {
  return { declarationOf: (name, at) => bodyLocalsOf(tree, documentText, cache).declarationOf(name, at) };
}

export function readsLocal(node: SyntaxNodeLike, read: (from: number, to: number) => string, at: number): boolean {
  let top = node;
  while (top.parent) top = top.parent;
  const { tree } = top as Partial<SyntaxNode>;
  return !!tree && new LocalBindings(tree, read, bodyDeclarationsOf(tree, () => read(0, tree.length))).bindingOf(at) !== null;
}

export function carryBodyLocals(
  before: Tree | undefined,
  after: Tree,
  edit: { fromA: number; toA: number; toB: number },
  documentText: () => string,
  cache?: LuauDocumentCache,
): void {
  const table = before && tables.get(before);
  const span = changedSpan(after);
  if (!table || !span) return;
  const text = documentText();
  const parts = rereadParts(
    after,
    text,
    lineIndexFor(text, cache),
    {
      from: Math.min(span.from, edit.fromA),
      to: Math.max(span.to ?? EVERYWHERE, edit.toB),
      shift: edit.toB - edit.toA,
    },
    { tree: before, parts: table.parts },
  );
  tables.set(after, new BodyLocals(parts, table));
}

export class BodyLocals {
  protected readonly index: LocalsIndex;

  constructor(
    readonly parts: readonly PlacedPart[],
    before?: BodyLocals,
  ) {
    this.index = before && sameParts(before.parts, parts) ? before.index : indexOf(parts);
  }

  answer(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    if (!list) return "";
    const around = this.flowsAround(at);
    let maybe = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const declared = list[i]!;
      if (!this.visibleAt(declared, at, around)) continue;
      if (at - this.startOf(declared.slot) <= declared.declaration.certainTo) return LOCAL_BY_NAME;
      maybe = true;
    }
    return maybe ? LOCAL_MAYBE : LOCAL_OUT_OF_SCOPE;
  }

  bindingPaths(name: string, at: number): BindingPaths {
    const list = this.index.declarations.get(name);
    if (!list) return "none";
    const around = this.flowsAround(at);
    let paths: BindingPaths = "none";
    for (const declared of list) {
      if (!this.visibleAt(declared, at, around)) continue;
      if (this.boundOnEveryPath(declared, at, around)) return "every";
      paths = "some";
    }
    return paths;
  }

  declarationOf(name: string, at: number): number | null {
    const list = this.index.declarations.get(name);
    if (!list) return null;
    const around = this.flowsAround(at);
    for (let i = list.length - 1; i >= 0; i--) {
      const declared = list[i]!;
      if (this.visibleAt(declared, at, around)) return this.positionOf(declared);
    }
    return null;
  }

  declared(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    return list?.some((declared) => this.positionOf(declared) === at) ? LOCAL_BY_NAME : "";
  }

  place(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    if (!list) return "";
    const around = this.flowsAround(at);
    const scene = [...around].at(-1);
    if (scene === undefined) return "";
    const next = this.firstAfter(list, at);
    const i = this.shadowedBefore(list, next, at, around, scene);
    if (i >= 0) return placeOfDepths(this.depthsFrom(this.placesOf(name, list), i));
    const isOfScene = (declared: PlacedDeclaration | undefined) => !!declared && this.sceneOf(declared.flow) === scene;
    return isOfScene(list[next - 1]) || isOfScene(list[next]) ? GLOBAL_PLACE : "";
  }

  declaredPlace(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    if (!list) return "";
    for (let i = this.firstAfter(list, at) - 1; i >= 0 && this.endOf(list[i]!.slot) >= at; i--) {
      if (this.positionOf(list[i]!) === at) return placeOfDepth(this.placesOf(name, list)[i]!.depth);
    }
    return "";
  }

  flowLocals(flowFrom: number, before = EVERYWHERE): string[] {
    const flow = this.index.flows.findIndex(({ slot }) => this.startOf(slot) === flowFrom);
    if (flow < 0) return [];
    const names: string[] = [];
    for (const [name, list] of this.index.declarations) {
      const declares = list.some(
        (declared) =>
          declared.flow === flow &&
          declared.declaration.block === null &&
          !declared.declaration.parameter &&
          this.positionOf(declared) < before,
      );
      if (declares) names.push(name);
    }
    return names;
  }

  protected depthsFrom(places: readonly DeclaredPlace[], from: number): number[] {
    const depths = new Set<number>();
    for (let i = from; i >= 0; i = places[i]!.hides) depths.add(places[i]!.depth);
    return [...depths].sort((a, b) => b - a);
  }

  protected placesOf(name: string, list: readonly PlacedDeclaration[]): readonly DeclaredPlace[] {
    const known = this.index.places.get(name);
    if (known) return known;
    const depths = this.depthsOf(list);
    const places = list.map((_, i) => ({ depth: depths[i]!, hides: this.hiddenBy(list, i) }));
    this.index.places.set(name, places);
    return places;
  }

  protected depthsOf(list: readonly PlacedDeclaration[]): number[] {
    const depths = list.map(() => 0);
    const withParameter = new Set(list.filter(({ declaration }) => declaration.parameter).map(({ flow }) => this.sceneOf(flow)));
    const numbered = list
      .map(({ flow, declaration: { block } }, i) => ({ i, flow, above: this.flowsAbove(flow), blocks: blocksAround(block) }))
      .filter(({ i, flow }) => flow >= 0 && !list[i]!.declaration.parameter)
      .sort((a, b) => a.above.length - b.above.length || a.blocks.length - b.blocks.length || a.i - b.i);
    const deepest = new Map<number, number>();
    const deepestIn = new Map<number | Block, number>();
    for (const { i, flow, above, blocks } of numbered) {
      const reserved = withParameter.has(this.sceneOf(flow)) ? 0 : -1;
      const around = [flow, ...blocks].map((scope) => deepestIn.get(scope) ?? -1);
      const depth = Math.max(reserved, ...above.map((outer) => deepest.get(outer) ?? -1), ...around) + 1;
      depths[i] = depth;
      deepestIn.set(blocks[0] ?? flow, depth);
      deepest.set(flow, Math.max(depth, deepest.get(flow) ?? -1));
    }
    return depths;
  }

  protected hiddenBy(list: readonly PlacedDeclaration[], i: number): number {
    const scene = this.sceneOf(list[i]!.flow);
    if (scene < 0) return -1;
    const at = this.positionOf(list[i]!);
    return this.shadowedBefore(list, i, at, this.flowsAround(at), scene);
  }

  protected flowsAbove(flow: number): number[] {
    const above: number[] = [];
    for (let at = this.index.flows[flow]?.parent ?? -1; at >= 0; at = this.index.flows[at]!.parent) above.push(at);
    return above;
  }

  protected shadowedBefore(
    list: readonly PlacedDeclaration[],
    end: number,
    at: number,
    around: Set<number>,
    scene: number,
  ): number {
    const { slot } = this.index.flows[scene]!;
    for (let i = end - 1; i >= 0 && list[i]!.slot >= slot; i--) {
      if (this.visibleAt(list[i]!, at, around)) return i;
    }
    return -1;
  }

  protected firstAfter(list: readonly PlacedDeclaration[], at: number): number {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.startOf(list[mid]!.slot) <= at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  protected sceneOf(flow: number): number {
    const { flows } = this.index;
    let scene = flow;
    while (scene >= 0 && flows[scene]!.parent >= 0) scene = flows[scene]!.parent;
    return scene;
  }

  protected boundOnEveryPath(declared: PlacedDeclaration, at: number, around: Set<number>): boolean {
    const { slot, flow, declaration } = declared;
    if (flow < 0) return true;
    const [innermost] = around;
    if (flow !== innermost || at - this.startOf(slot) > declaration.boundTo) return false;
    const from = this.positionOf(declared);
    const to = this.endOfLoops(from, at);
    return !this.index.labels.some((label) => {
      const position = this.startOf(label.slot) + label.at;
      return label.flow === flow && from < position && position <= to;
    });
  }

  protected endOfLoops(after: number, at: number): number {
    let end = at;
    for (const { slot, from, to } of this.index.loops) {
      const start = this.startOf(slot);
      if (after < start + from && start + from <= at) end = Math.max(end, start + to);
    }
    return end;
  }

  protected startOf(slot: number): number {
    return this.parts[slot]!.at;
  }

  protected endOf(slot: number): number {
    const { at, part } = this.parts[slot]!;
    return at + part.length;
  }

  protected positionOf({ slot, declaration }: PlacedDeclaration): number {
    return this.startOf(slot) + declaration.at;
  }

  protected visibleAt({ slot, flow, declaration }: PlacedDeclaration, at: number, around: Set<number>): boolean {
    const within = at - this.startOf(slot);
    return (
      declaration.visibleFrom <= within &&
      (within < declaration.to || (declaration.throughCondition && this.inConditionAfter(slot, at))) &&
      !declaration.hidden.some(({ from, to }) => from < within && within <= to) &&
      (flow < 0 || around.has(flow))
    );
  }

  protected inConditionAfter(slot: number, at: number): boolean {
    return this.parts[slot + 1]?.part.kind === "condition" && at < this.endOf(slot + 1);
  }

  protected flowsAround(at: number): Set<number> {
    const { flows } = this.index;
    const around = new Set<number>();
    let lo = 0;
    let hi = flows.length - 1;
    let last = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.startOf(flows[mid]!.slot) <= at) {
        last = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let flow = last; flow >= 0; flow = flows[flow]!.parent) {
      if (this.reaches(flows[flow]!, at)) around.add(flow);
    }
    return around;
  }

  protected reaches({ endSlot }: Flow, at: number): boolean {
    if (endSlot < 0) return true;
    return this.parts[endSlot]!.part.kind === "end" ? at <= this.endOf(endSlot) : at < this.startOf(endSlot);
  }
}

function sameParts(before: readonly PlacedPart[], after: readonly PlacedPart[]): boolean {
  return before.length === after.length && before.every(({ part }, i) => part === after[i]!.part);
}

function indexOf(parts: readonly PlacedPart[]): LocalsIndex {
  const index: LocalsIndex = { declarations: new Map(), places: new Map(), flows: [], labels: [], loops: [] };
  const open: number[] = [];
  parts.forEach(({ part }, slot) => {
    if (part.kind === "flow" || part.kind === "end") {
      for (const flow of open.splice(part.depth)) index.flows[flow]!.endSlot = slot;
    }
    if (part.kind === "end") return;
    if (part.kind === "flow") {
      index.flows.push({ slot, endSlot: -1, parent: open[open.length - 1] ?? -1 });
      open.push(index.flows.length - 1);
    }
    const flow = open[open.length - 1] ?? -1;
    for (const at of labelsOf(part)) index.labels.push({ slot, flow, at });
    for (const loop of loopsOf(part)) index.loops.push({ slot, ...loop });
    for (const declaration of declarationsOf(part)) {
      const placed = { slot, flow, declaration };
      const list = index.declarations.get(declaration.name);
      if (list) list.push(placed);
      else index.declarations.set(declaration.name, [placed]);
    }
  });
  return index;
}

const NO_LABELS: readonly number[] = [];
const LABEL_AT_START: readonly number[] = [0];
const partLabels = new WeakMap<Part, readonly number[]>();

function labelsOf(part: Part): readonly number[] {
  if (part.kind === "label") return LABEL_AT_START;
  if (part.kind !== "statement") return NO_LABELS;
  let labels = partLabels.get(part);
  if (!labels) {
    const nested: PlacedPart[] = [];
    placeParts(part.entries, 0, nested);
    labels = [...part.labels, ...nested.flatMap((placed) => labelsOf(placed.part).map((at) => placed.at + at))];
    partLabels.set(part, labels);
  }
  return labels;
}

const NO_LOOPS: readonly Range[] = [];
const partLoops = new WeakMap<Part, readonly Range[]>();

function loopsOf(part: Part): readonly Range[] {
  if (part.kind !== "statement") return NO_LOOPS;
  let loops = partLoops.get(part);
  if (!loops) {
    const nested: PlacedPart[] = [];
    placeParts(part.entries, 0, nested);
    const isLoop = part.node in LOOPS || REPEAT_LOOPS.has(part.node);
    loops = [
      ...(isLoop ? [{ from: 0, to: part.length }] : NO_LOOPS),
      ...nested.flatMap(({ at, part }) => loopsOf(part).map(({ from, to }) => ({ from: at + from, to: at + to }))),
    ];
    partLoops.set(part, loops);
  }
  return loops;
}

const partDeclarations = new WeakMap<Part, readonly Declaration[]>();

function declarationsOf(part: Part): readonly Declaration[] {
  let declarations = partDeclarations.get(part);
  if (!declarations) {
    const found: Declaration[] = [];
    if (part.kind === "flow") {
      for (const { name, at, to } of part.parameters) declare({ name, at, visibleFrom: to }, 0, FLOW_REACH, found, true);
    } else if (part.kind === "statement") {
      collect(part.entries, 0, FLOW_REACH, found, true);
      found.sort((a, b) => a.visibleFrom - b.visibleFrom);
    }
    declarations = found;
    partDeclarations.set(part, declarations);
  }
  return declarations;
}

function blocksAround(block: Block | null): Block[] {
  const blocks: Block[] = [];
  for (let at = block; at; at = at.outer) blocks.push(at);
  return blocks;
}

function declare(
  local: { name: string; at: number; visibleFrom: number },
  origin: number,
  { block, to, throughCondition, hidden, certainTo, boundTo }: Reach,
  found: Declaration[],
  parameter = false,
): void {
  found.push({
    name: local.name,
    at: origin + local.at,
    parameter,
    block,
    visibleFrom: origin + local.visibleFrom,
    to,
    throughCondition,
    hidden,
    certainTo,
    boundTo,
  });
}

function collect(
  entries: readonly ScopeEntry<Part>[],
  origin: number,
  reach: Reach,
  found: Declaration[],
  beforeNextSlot: boolean,
  conditionTo?: number,
): void {
  entries.forEach((entry, i) => {
    switch (entry.kind) {
      case "local":
        declare(entry, origin, reach, found);
        return;
      case "statement": {
        if (entry.part.kind !== "statement") return;
        const next = entries[i + 1];
        const condition = next?.kind === "statement" && next.part.kind === "condition" ? next : undefined;
        const end = condition && origin + (condition.to ?? condition.at + condition.part.length);
        collect(entry.part.entries, origin + entry.at, reach, found, false, end);
        return;
      }
      case "block": {
        const to = (entry.awaitsCondition ? conditionTo : undefined) ?? origin + entry.to;
        const throughCondition = entry.awaitsCondition && beforeNextSlot;
        collect(entry.entries, origin, { ...FLOW_REACH, block: { outer: reach.block }, to, throughCondition }, found, false);
        return;
      }
      case "choose":
        collectChoose(entry, origin, reach, found);
        return;
    }
  });
}

function collectChoose(entry: ChooseEntry<Part>, origin: number, reach: Reach, found: Declaration[]): void {
  const to = origin + entry.to;
  const choicesEnd = entry.thenAt === undefined ? to : origin + entry.thenAt;
  const deferred: Reach = {
    ...reach,
    hidden: [...reach.hidden, ...reach.pending],
    certainTo: reach.pending.length > 0 ? Math.min(reach.certainTo, to) : reach.certainTo,
    boundTo: reach.pending.length > 0 ? Math.min(reach.boundTo, to) : reach.boundTo,
    pending: [],
  };
  const collectBeforeOption = (body: readonly ScopeEntry<Part>[], next: number | undefined) => {
    const pending = next === undefined ? reach.pending : [...reach.pending, { from: next, to: choicesEnd }];
    collect(body, origin, { ...reach, pending }, found, false);
  };
  const boundAt = (body: number) => (entry.bodies[body] ? origin + entry.bodies[body].at : undefined);
  collectBeforeOption(entry.preamble, boundAt(0));
  entry.bodies.forEach(({ isOption, entries }, i) => {
    const next = boundAt(i + 1);
    if (!isOption) {
      collectBeforeOption(entries, next);
      return;
    }
    collect(
      entries,
      origin,
      {
        ...deferred,
        hidden: next === undefined ? deferred.hidden : [...deferred.hidden, { from: next, to: choicesEnd }],
        certainTo: Math.min(deferred.certainTo, next ?? to),
        boundTo: Math.min(deferred.boundTo, next ?? choicesEnd),
      },
      found,
      false,
    );
  });
  collect(entry.gather, origin, deferred, found, false);
}
