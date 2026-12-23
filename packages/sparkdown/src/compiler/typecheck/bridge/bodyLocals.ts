import type { Tree } from "@lezer/common";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { topLevelNodes } from "../../syntax/cstTraversal";
import { readParts, rereadParts, type Part, type PlacedPart } from "./bodyLocalParts";
import { lineIndexFor, type LuauDocumentCache } from "./luauDocumentCache";
import type { ChooseEntry, ClosureRead, ScopeEntry } from "./statementScopes";

export const LOCAL_BY_NAME = "only";

export const LOCAL_OUT_OF_SCOPE = "none";

export const LOCAL_MAYBE = "maybe";

interface Range {
  from: number;
  to: number;
}

type Place = "flow" | "block" | "arm";

interface Declaration {
  name: string;
  at: number;
  parameter: boolean;
  place: Place;
  block: object | null;
  visibleFrom: number;
  to: number;
  throughCondition: boolean;
  hidden: readonly Range[];
  certainTo: number;
}

interface Reach {
  place: Place;
  block: object | null;
  to: number;
  throughCondition: boolean;
  hidden: readonly Range[];
  certainTo: number;
  pending: readonly Range[];
}

const EVERYWHERE = Number.POSITIVE_INFINITY;

const FLOW_REACH: Reach = {
  place: "flow",
  block: null,
  to: EVERYWHERE,
  throughCondition: false,
  hidden: [],
  certainTo: EVERYWHERE,
  pending: [],
};

interface PlacedDeclaration {
  slot: number;
  flow: number;
  declaration: Declaration;
  cell?: string;
}

interface Found {
  declared: PlacedDeclaration;
  certain: boolean;
}

interface Flow {
  slot: number;
  endSlot: number;
  parent: number;
}

interface LocalsIndex {
  declarations: Map<string, PlacedDeclaration[]>;
  flows: Flow[];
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

export function carryBodyLocals(
  before: Tree | undefined,
  after: Tree,
  edit: { fromA: number; toA: number; toB: number },
  documentText: () => string,
  cache?: LuauDocumentCache,
): void {
  const table = before && tables.get(before);
  const reparsed = after.prop(cachedCompilerProp);
  if (!table || reparsed?.reparsedFrom == null) return;
  const text = documentText();
  const parts = rereadParts(
    after.topNode,
    text,
    lineIndexFor(text, cache),
    {
      from: Math.min(reparsed.reparsedFrom, edit.fromA),
      to: Math.max(reparsed.reparsedTo ?? EVERYWHERE, edit.toB),
      shift: edit.toB - edit.toA,
    },
    { top: before.topNode, parts: table.parts },
  );
  tables.set(after, new BodyLocals(parts, table));
}

export class BodyLocals {
  protected readonly index: LocalsIndex;

  constructor(
    readonly parts: readonly PlacedPart[],
    before?: BodyLocals,
  ) {
    if (before && sameParts(before.parts, parts)) {
      this.index = before.index;
    } else {
      this.index = indexOf(parts);
      this.markCells();
    }
  }

  answer(name: string, at: number): string {
    if (!this.index.declarations.has(name)) return "";
    const found = this.find(name, at);
    if (!found) return LOCAL_OUT_OF_SCOPE;
    if (typeof found === "string") return found;
    return found.certain ? (found.declared.cell ?? LOCAL_BY_NAME) : LOCAL_BY_NAME;
  }

  declarationOf(name: string, at: number): number | null {
    const list = this.index.declarations.get(name);
    if (!list) return null;
    const around = this.flowsAround(at);
    for (let i = list.length - 1; i >= 0; i--) {
      const declared = list[i]!;
      if (declared.declaration.place !== "arm" && this.visibleAt(declared, at, around)) return this.positionOf(declared);
    }
    return null;
  }

  declared(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    const found = list?.find((declared) => this.positionOf(declared) === at);
    return found ? (found.cell ?? LOCAL_BY_NAME) : "";
  }

  flowLocals(flowFrom: number): string[] {
    const flow = this.index.flows.findIndex(({ slot }) => this.startOf(slot) === flowFrom);
    if (flow < 0) return [];
    const names: string[] = [];
    for (const [name, list] of this.index.declarations) {
      const declares = list.some(
        (declared) => declared.flow === flow && declared.declaration.place === "flow" && !declared.declaration.parameter,
      );
      if (declares) names.push(name);
    }
    return names;
  }

  protected find(name: string, at: number): Found | typeof LOCAL_MAYBE | null {
    const list = this.index.declarations.get(name)!;
    const around = this.flowsAround(at);
    let maybe = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const declared = list[i]!;
      if (!this.visibleAt(declared, at, around)) continue;
      if (at - this.startOf(declared.slot) <= declared.declaration.certainTo) return { declared, certain: !maybe };
      maybe = true;
    }
    return maybe ? LOCAL_MAYBE : null;
  }

  protected markCells(): void {
    const redeclared = redeclaredIn(this.index);
    if (redeclared.size === 0) return;
    this.parts.forEach(({ at, part }) => {
      for (const read of closureReadsOf(part)) {
        const cells = redeclared.get(read.name);
        const found = cells && this.find(read.name, at + read.at);
        if (found && typeof found !== "string" && found.certain) {
          const cell = cells.get(found.declared);
          if (cell) found.declared.cell = cell;
        }
      }
    });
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
      const { endSlot } = flows[flow]!;
      if (endSlot < 0 || at <= this.endOf(endSlot)) around.add(flow);
    }
    return around;
  }
}

function sameParts(before: readonly PlacedPart[], after: readonly PlacedPart[]): boolean {
  return before.length === after.length && before.every(({ part }, i) => part === after[i]!.part);
}

function indexOf(parts: readonly PlacedPart[]): LocalsIndex {
  const index: LocalsIndex = { declarations: new Map(), flows: [] };
  const open: number[] = [];
  parts.forEach(({ part }, slot) => {
    if (part.kind === "end") {
      const flow = open.pop();
      if (flow !== undefined) index.flows[flow]!.endSlot = slot;
      return;
    }
    if (part.kind === "flow") {
      index.flows.push({ slot, endSlot: -1, parent: open[open.length - 1] ?? -1 });
      open.push(index.flows.length - 1);
    }
    const flow = open[open.length - 1] ?? -1;
    for (const declaration of declarationsOf(part)) {
      const placed = { slot, flow, declaration };
      const list = index.declarations.get(declaration.name);
      if (list) list.push(placed);
      else index.declarations.set(declaration.name, [placed]);
    }
  });
  return index;
}

function redeclaredIn({ declarations, flows }: LocalsIndex): Map<string, Map<PlacedDeclaration, string>> {
  const redeclared = new Map<string, Map<PlacedDeclaration, string>>();
  for (const [name, list] of declarations) {
    if (list.length === 1) continue;
    const cells = new Map<PlacedDeclaration, string>();
    const later = new Set<object | number>();
    for (let i = list.length - 1; i >= 0; i--) {
      const { flow, declaration } = list[i]!;
      const scope = declaration.block ?? flow;
      if (later.has(scope)) cells.set(list[i]!, ordinalWithinScene(list, i, flows));
      later.add(scope);
    }
    if (cells.size > 0) redeclared.set(name, cells);
  }
  return redeclared;
}

function ordinalWithinScene(list: readonly PlacedDeclaration[], at: number, flows: readonly Flow[]): string {
  const scene = outermost(list[at]!.flow, flows);
  let ordinal = 1;
  for (let i = at - 1; i >= 0 && outermost(list[i]!.flow, flows) === scene; i--) ordinal++;
  return String(ordinal);
}

function outermost(flow: number, flows: readonly Flow[]): number {
  let outer = flow;
  while (outer >= 0 && flows[outer]!.parent >= 0) outer = flows[outer]!.parent;
  return outer;
}

const partClosureReads = new WeakMap<Part, readonly ClosureRead[]>();

function closureReadsOf(part: Part): readonly ClosureRead[] {
  if (part.kind !== "statement") return [];
  let reads = partClosureReads.get(part);
  if (!reads) {
    const within = (entries: readonly ScopeEntry<Part>[]): ClosureRead[] =>
      entries.flatMap((entry) => {
        if (entry.kind === "local") return [];
        if (entry.kind === "statement") return closureReadsOf(entry.part).map(({ name, at }) => ({ name, at: at + entry.at }));
        return entry.kind === "choose" ? [...entry.bodies.flatMap(within), ...within(entry.gather)] : within(entry.entries);
      });
    reads = [...part.closureReads, ...within(part.entries)];
    partClosureReads.set(part, reads);
  }
  return reads;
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

function declare(
  local: { name: string; at: number; visibleFrom: number },
  origin: number,
  { place, block, to, throughCondition, hidden, certainTo }: Reach,
  found: Declaration[],
  parameter = false,
): void {
  found.push({
    name: local.name,
    at: origin + local.at,
    parameter,
    place,
    block,
    visibleFrom: origin + local.visibleFrom,
    to,
    throughCondition,
    hidden,
    certainTo,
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
        const end = condition && origin + condition.at + condition.part.length;
        collect(entry.part.entries, origin + entry.at, reach, found, false, end);
        return;
      }
      case "block": {
        const to = (entry.awaitsCondition ? conditionTo : undefined) ?? origin + entry.to;
        const throughCondition = entry.awaitsCondition && beforeNextSlot;
        collect(entry.entries, origin, { ...FLOW_REACH, place: "block", block: {}, to, throughCondition }, found, false);
        return;
      }
      case "arms":
        collect(entry.entries, origin, { ...FLOW_REACH, place: "arm", block: {}, to: origin + entry.to, certainTo: -1 }, found, false);
        return;
      case "choose":
        collectChoose(entry, origin, reach, found);
        return;
    }
  });
}

function collectChoose(entry: ChooseEntry<Part>, origin: number, reach: Reach, found: Declaration[]): void {
  const to = origin + entry.to;
  const choices = entry.choices.map((choice) => origin + choice);
  const choicesEnd = entry.thenAt === undefined ? to : origin + entry.thenAt;
  const deferred: Reach = {
    ...reach,
    hidden: [...reach.hidden, ...reach.pending],
    certainTo: reach.pending.length > 0 ? Math.min(reach.certainTo, to) : reach.certainTo,
    pending: [],
  };
  entry.bodies.forEach((body, passed) => {
    const next = choices[passed];
    if (passed === 0) {
      const pending = next === undefined ? reach.pending : [...reach.pending, { from: next, to: choicesEnd }];
      collect(body, origin, { ...reach, pending }, found, false);
      return;
    }
    collect(
      body,
      origin,
      {
        ...deferred,
        hidden: next === undefined ? deferred.hidden : [...deferred.hidden, { from: next, to: choicesEnd }],
        certainTo: Math.min(deferred.certainTo, next ?? to),
      },
      found,
      false,
    );
  });
  collect(entry.gather, origin, deferred, found, false);
}
