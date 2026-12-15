import type { Tree } from "@lezer/common";
import { cachedCompilerProp } from "@impower/textmate-grammar-tree/src/tree/props/cachedCompilerProp";
import { readParts, rereadParts, type Part, type PlacedPart, type ReadText } from "./rootLocalParts";
import { topLevelNodes } from "./topLevelNodes";

export const ROOT_ONLY = "only";

export const ROOT_IN_BLOCK = "inBlock";

export const ROOT_NONE = "none";

export const ROOT_MAYBE = "maybe";

interface Range {
  from: number;
  to: number;
}

interface Declaration {
  name: string;
  at: number;
  parameter?: boolean;
  visibleFrom: number;
  hidden: readonly Range[];
  certainTo: number;
}

interface BlockDeclaration extends Range {
  name: string;
}

interface PartFacts {
  declarations: Declaration[];
  blocks: Range[];
  blockDeclarations: BlockDeclaration[];
}

interface Reach {
  hidden: readonly Range[];
  certainTo: number;
  pending: readonly Range[];
}

const EVERYWHERE: Reach = { hidden: [], certainTo: Number.POSITIVE_INFINITY, pending: [] };

interface RootDeclaration {
  slot: number;
  flow: number;
  declaration: Declaration;
}

interface Flow {
  slot: number;
  endSlot: number;
  parent: number;
}

interface RootIndex {
  declarations: Map<string, RootDeclaration[]>;
  flows: Flow[];
  blocks: { slot: number; block: Range }[];
  blockDeclarations: Map<string, { slot: number; block: Range }[]>;
}

const tables = new WeakMap<Tree, RootLocals>();

export function rootLocalsOf(tree: Tree, read: ReadText): RootLocals {
  let table = tables.get(tree);
  if (!table) {
    table = new RootLocals(readParts(topLevelNodes(tree), read));
    tables.set(tree, table);
  }
  return table;
}

export function carryRootLocals(
  before: Tree | undefined,
  after: Tree,
  edit: { fromA: number; toA: number; toB: number },
  read: ReadText,
): void {
  const table = before && tables.get(before);
  const reparsed = after.prop(cachedCompilerProp);
  if (!table || reparsed?.reparsedFrom == null) return;
  const parts = rereadParts(
    after.topNode,
    read,
    {
      from: Math.min(reparsed.reparsedFrom, edit.fromA),
      to: Math.max(reparsed.reparsedTo ?? Number.POSITIVE_INFINITY, edit.toB),
      shift: edit.toB - edit.toA,
    },
    { top: before.topNode, parts: table.parts },
  );
  tables.set(after, new RootLocals(parts, table));
}

export class RootLocals {
  protected readonly index: RootIndex;

  constructor(
    readonly parts: readonly PlacedPart[],
    before?: RootLocals,
  ) {
    this.index =
      before && sameParts(before.parts, parts) ? before.index : indexOf(parts);
  }

  answer(name: string, at: number): string {
    if (this.inBlock(at)) return ROOT_IN_BLOCK;
    return this.answerIgnoringBlocks(name, at);
  }

  answerIgnoringBlocks(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    if (!list) return "";
    const around = this.flowsAround(at);
    let maybe = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const declared = list[i]!;
      if (this.visibleAt(declared, at, around)) {
        if (at - this.startOf(declared.slot) <= declared.declaration.certainTo) return ordinal(list, i);
        maybe = true;
      }
    }
    return maybe ? ROOT_MAYBE : ROOT_NONE;
  }

  declarationOf(name: string, at: number): number | null {
    const list = this.index.declarations.get(name);
    if (!list) return null;
    const around = this.flowsAround(at);
    for (let i = list.length - 1; i >= 0; i--) {
      if (this.visibleAt(list[i]!, at, around)) return this.positionOf(list[i]!);
    }
    return null;
  }

  declared(name: string, at: number): string {
    const list = this.index.declarations.get(name);
    if (!list) return "";
    const i = list.findIndex((declared) => this.positionOf(declared) === at);
    if (i < 0) return "";
    return ordinal(list, i);
  }

  flowLocals(flowFrom: number): string[] {
    const flow = this.index.flows.findIndex(({ slot }) => this.startOf(slot) === flowFrom);
    if (flow < 0) return [];
    const names: string[] = [];
    for (const [name, list] of this.index.declarations) {
      if (list.some((declared) => declared.flow === flow && !declared.declaration.parameter)) names.push(name);
    }
    return names;
  }

  blockLocal(name: string, at: number): boolean {
    return (
      this.index.blockDeclarations.get(name)?.some(({ slot, block }) => {
        const within = at - this.startOf(slot);
        return block.from <= within && within <= block.to;
      }) ?? false
    );
  }

  protected startOf(slot: number): number {
    return this.parts[slot]!.at;
  }

  protected positionOf({ slot, declaration }: RootDeclaration): number {
    return this.startOf(slot) + declaration.at;
  }

  protected visibleAt({ slot, flow, declaration }: RootDeclaration, at: number, around: Set<number>): boolean {
    const within = at - this.startOf(slot);
    return (
      declaration.visibleFrom <= within &&
      !declaration.hidden.some(({ from, to }) => from < within && within <= to) &&
      (flow < 0 || around.has(flow))
    );
  }

  protected inBlock(at: number): boolean {
    const { blocks } = this.index;
    let lo = 0;
    let hi = blocks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const { slot, block } = blocks[mid]!;
      const within = at - this.startOf(slot);
      if (within < block.from) hi = mid - 1;
      else if (within > block.to) lo = mid + 1;
      else return true;
    }
    return false;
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
      if (at <= this.flowEnd(flows[flow]!)) around.add(flow);
    }
    return around;
  }

  protected flowEnd({ endSlot }: Flow): number {
    if (endSlot < 0) return Number.POSITIVE_INFINITY;
    const { at, part } = this.parts[endSlot]!;
    return at + part.length;
  }
}

function sameParts(before: readonly PlacedPart[], after: readonly PlacedPart[]): boolean {
  return before.length === after.length && before.every(({ part }, i) => part === after[i]!.part);
}

function ordinal(list: readonly RootDeclaration[], i: number): string {
  return list.length === 1 || (list[i]!.flow >= 0 && list.every(({ flow }) => flow >= 0))
    ? ROOT_ONLY
    : String(i + 1);
}

function addTo<T>(map: Map<string, T[]>, name: string, value: T): void {
  const list = map.get(name);
  if (list) list.push(value);
  else map.set(name, [value]);
}

function indexOf(parts: readonly PlacedPart[]): RootIndex {
  const index: RootIndex = { declarations: new Map(), flows: [], blocks: [], blockDeclarations: new Map() };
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
    const facts = factsOf(part);
    const flow = open[open.length - 1] ?? -1;
    for (const declaration of facts.declarations) {
      addTo(index.declarations, declaration.name, { slot, flow, declaration });
    }
    for (const block of facts.blocks) index.blocks.push({ slot, block });
    for (const block of facts.blockDeclarations) addTo(index.blockDeclarations, block.name, { slot, block });
  });
  return index;
}

const partFacts = new WeakMap<Part, PartFacts>();

function factsOf(part: Part): PartFacts {
  let facts = partFacts.get(part);
  if (!facts) {
    facts = { declarations: [], blocks: [], blockDeclarations: [] };
    if (part.kind === "flow") {
      for (const { name, at, to } of part.parameters) {
        facts.declarations.push({
          name,
          at,
          visibleFrom: to,
          hidden: EVERYWHERE.hidden,
          certainTo: EVERYWHERE.certainTo,
          parameter: true,
        });
      }
    } else {
      collect(part, 0, EVERYWHERE, facts);
    }
    partFacts.set(part, facts);
  }
  return facts;
}

function collect(part: Part, at: number, reach: Reach, facts: PartFacts): void {
  switch (part.kind) {
    case "declaration":
      for (const name of part.names) {
        facts.declarations.push({
          name: name.name,
          at: at + name.at,
          visibleFrom: at + part.length,
          hidden: reach.hidden,
          certainTo: reach.certainTo,
        });
      }
      return;
    case "group":
      for (const child of part.children) collect(child.part, at + child.at, reach, facts);
      return;
    case "block":
      facts.blocks.push({ from: at, to: at + part.length });
      collectBlock(part, at, facts);
      return;
    case "bodies":
      collectBodies(part, at, reach, facts);
      return;
  }
}

function collectBlock(part: Part & { kind: "block" }, at: number, facts: PartFacts): void {
  const to = at + part.length;
  for (const name of part.loopNames) {
    facts.blockDeclarations.push({ name, from: at + part.loopFrom, to });
  }
  collectInBlock(part.children, at, to, facts);
}

function collectInBlock(children: readonly PlacedPart[], origin: number, to: number, facts: PartFacts): void {
  for (const child of children) {
    const at = origin + child.at;
    const { part } = child;
    if (part.kind === "block") {
      collectBlock(part, at, facts);
    } else if (part.kind === "declaration") {
      for (const name of part.names) {
        facts.blockDeclarations.push({
          name: name.name,
          from: at + (part.isFunction ? name.to : part.length),
          to,
        });
      }
    } else if (part.kind === "group") {
      collectInBlock(part.children, at, to, facts);
    }
  }
}

function collectBodies(part: Part & { kind: "bodies" }, at: number, reach: Reach, facts: PartFacts): void {
  const contentEnd = at + part.contentEnd;
  const choices: number[] = [];
  let choicesEnd = contentEnd;
  for (const child of part.children) {
    if (child.part.kind === "choice") choices.push(at + child.at);
    else if (child.part.kind === "bodies" && child.part.isThen) choicesEnd = at + child.at;
  }
  const preamble: Reach =
    choices.length > 0
      ? { ...reach, pending: [...reach.pending, { from: choices[0]!, to: choicesEnd }] }
      : reach;
  const deferred: Reach = {
    hidden: [...reach.hidden, ...reach.pending],
    certainTo: reach.pending.length > 0 ? Math.min(reach.certainTo, contentEnd) : reach.certainTo,
    pending: [],
  };
  let passed = 0;
  for (const child of part.children) {
    if (child.part.kind === "choice") {
      passed++;
      continue;
    }
    const next = choices[passed];
    const isThen = child.part.kind === "bodies" && child.part.isThen;
    collect(
      child.part,
      at + child.at,
      passed === 0
        ? preamble
        : isThen
          ? deferred
          : {
              hidden: next !== undefined ? [...deferred.hidden, { from: next, to: choicesEnd }] : deferred.hidden,
              certainTo: Math.min(deferred.certainTo, next ?? contentEnd),
              pending: [],
            },
      facts,
    );
  }
}
