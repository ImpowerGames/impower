import type { SyntaxNode, Tree } from "@lezer/common";
import { keepsItsOptions } from "../../syntax/alternators";
import { flowBlockHolding, nodeAfter, statementsFrom, statementStartingAt } from "../../syntax/cstTraversal";
import { FLOWS } from "../../syntax/declarations";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { LUAU_STATEMENTS, STORY_ALTERNATORS } from "./LuauUnitNodes";
import { findAll, findDescendant, type LineIndex } from "./luauLexUtils";
import { isAlternator, isDialogue, readStatementScopes, readStoryArmScopes, readTextScopes, type ArmFindings, type KnownRun, type PartWithOptions, type ScopeEntry, type SettledRun } from "./statementScopes";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export interface ParameterName {
  name: string;
  at: number;
  to: number;
}

interface PartSpan extends PartWithOptions {
  node: string;
  length: number;
}

export type Part = PartSpan &
  (
    | { kind: "flow"; depth: number; parameters: readonly ParameterName[] }
    | { kind: "end"; depth: number }
    | { kind: "condition" }
    | { kind: "label" }
    | {
        kind: "statement";
        entries: readonly ScopeEntry<Part>[];
        settled: readonly SettledRun[];
        labels: readonly number[];
      }
  );

export interface PlacedPart {
  at: number;
  part: Part;
}

export interface ReparsedWindow {
  from: number;
  to: number;
  shift: number;
}

type PartsAt = ReadonlyMap<number, Part>;

function flowBlocksHolding(statement: SyntaxNode): string[] {
  const names: string[] = [];
  for (let block = flowBlockHolding(statement); block; block = flowBlockHolding(block.parent!)) names.push(block.name);
  return names;
}

const inSameFlowBlocks = (a: SyntaxNode, b: SyntaxNode): boolean => flowBlocksHolding(a).join() === flowBlocksHolding(b).join();

export function readParts(nodes: readonly SyntaxNode[], text: string, index: LineIndex): PlacedPart[] {
  const reader = new PartReader(text, index);
  const parts: PlacedPart[] = [];
  for (const node of nodes) {
    const part = reader.topPart(node);
    if (part) parts.push({ at: node.from, part });
  }
  return parts;
}

export function rereadParts(
  tree: Tree,
  text: string,
  index: LineIndex,
  window: ReparsedWindow,
  before: { tree: Tree; parts: readonly PlacedPart[] },
): PlacedPart[] {
  const reader = new PartReader(text, index, window);
  const parts: PlacedPart[] = [];
  const opening = new Map<number, Part>();
  for (const placed of before.parts) {
    if (placed.at + placed.part.length >= window.from) {
      if (placed.at >= window.from) break;
      opening.set(placed.at, placed.part);
    } else {
      parts.push(placed);
    }
  }
  let old: SyntaxNode | null = null;
  let keepsRest = false;
  for (const child of statementsFrom(tree, window.from)) {
    if (child.from > window.to) {
      const was = child.from - window.shift;
      old = old ? nodeAfter(old) : statementStartingAt(before.tree, was, child.name);
      if (old && (old.from !== was || old.name !== child.name || old.to !== child.to - window.shift)) old = null;
      if (old && inSameFlowBlocks(old, child)) {
        for (const { at, part } of before.parts) {
          if (at >= was) parts.push({ at: at + window.shift, part });
        }
        break;
      }
      if (old && !keepsRest) {
        for (const { at, part } of before.parts) {
          if (at >= was) opening.set(at, part);
        }
        keepsRest = true;
      }
    }
    const part = reader.topPart(child, opening);
    if (part) parts.push({ at: child.from, part });
  }
  return parts;
}

class PartReader {
  constructor(
    protected readonly text: string,
    protected readonly index: LineIndex,
    protected readonly window?: ReparsedWindow,
  ) {}

  topPart(node: SyntaxNode, before?: PartsAt): Part | null {
    const span: PartSpan = { node: node.name, length: node.to - node.from };
    if (FLOWS.has(node.name)) return { ...span, kind: "flow", depth: flowBlocksHolding(node).length - 1, parameters: this.parameters(node) };
    if (node.name === "LuauEndKeyword") {
      const depth = flowBlocksHolding(node).length - 1;
      return depth < 0 ? null : { ...span, kind: "end", depth };
    }
    if (node.name === "LabelAnchor") return { ...span, kind: "label" };
    if (!LUAU_STATEMENTS.has(node.name) && !isAlternator(node) && !isDialogue(node)) return null;
    const part = this.part(node, before);
    return part.kind === "statement" && part.entries.length + part.settled.length + part.labels.length === 0 ? null : part;
  }

  protected part(node: SyntaxNodeLike, before?: PartsAt): Part {
    const kept = before && this.kept(node, before);
    if (kept) return kept;
    const span: PartSpan = { node: node.name, length: node.to - node.from };
    if (isExplicitRuleName(node.name, "LuauUntilCondition")) return { ...span, kind: "condition" };
    const opening = before && this.openingPart(node, before);
    const placed: PlacedPart[] = [];
    if (opening) placeParts(opening.entries, node.from, placed);
    const within = new Map(placed.map(({ at, part }) => [at, part]));
    const partOf = (child: SyntaxNodeLike) => this.part(child, within);
    if (STORY_ALTERNATORS.has(node.name)) {
      const found: ArmFindings = { labels: [], hasOption: false };
      const entries = readStoryArmScopes(node, node.from, this.text, partOf, found);
      if (found.hasOption) span.holdsOptions = true;
      return { ...span, kind: "statement", entries, settled: [], labels: found.labels };
    }
    if (isDialogue(node)) return { ...span, kind: "statement", entries: readTextScopes(node, node.from, this.text, partOf), settled: [], labels: [] };
    const known = opening ? this.knownRuns(opening.settled, node.from, within) : [];
    const { entries, settled, labels, hasOption } = readStatementScopes(node, this.text, this.index, partOf, known);
    if (hasOption && !keepsItsOptions(node)) span.holdsOptions = true;
    return { ...span, kind: "statement", entries, settled, labels };
  }

  protected kept(node: SyntaxNodeLike, before: PartsAt): Part | undefined {
    const { window } = this;
    if (!window) return undefined;
    const shift = node.to < window.from ? 0 : node.from > window.to ? window.shift : undefined;
    if (shift === undefined) return undefined;
    const part = before.get(node.from - shift);
    return part?.node === node.name && part.length === node.to - node.from ? part : undefined;
  }

  protected openingPart(node: SyntaxNodeLike, before: PartsAt): (Part & { kind: "statement" }) | undefined {
    const opening = this.window && node.from < this.window.from ? before.get(node.from) : undefined;
    return opening?.kind === "statement" && opening.node === node.name ? opening : undefined;
  }

  protected knownRuns(settled: readonly SettledRun[], origin: number, parts: PartsAt): KnownRun<Part>[] {
    const { from: windowFrom, to: windowTo, shift } = this.window!;
    const known: KnownRun<Part>[] = [];
    const add = (from: number, last: number, { statements, labels }: Pick<KnownRun<Part>, "statements" | "labels">, by: number) => {
      if (from >= last) return;
      const isWithin = (span: { from: number; to: number }) => span.from >= from && span.to <= last;
      known.push({
        from: from + by,
        last: last + by,
        statements: statements.filter(isWithin).map(({ part, ...span }) => ({ from: span.from + by, to: span.to + by, part })),
        labels: labels.filter(isWithin).map((span) => ({ from: span.from + by, to: span.to + by })),
      });
    };
    for (const run of settled) {
      const statements = run.statements.flatMap(({ from, to }) => {
        const part = parts.get(origin + from);
        return part ? [{ from: origin + from, to: origin + to, part }] : [];
      });
      if (statements.length < run.statements.length) continue;
      const labels = run.labels.map(({ from, to }) => ({ from: origin + from, to: origin + to }));
      add(origin + run.from, Math.min(origin + run.last, windowFrom - 1), { statements, labels }, 0);
      add(Math.max(origin + run.from, windowTo - shift + 1), origin + run.last, { statements, labels }, shift);
    }
    return known;
  }

  protected parameters(flow: SyntaxNode): ParameterName[] {
    const list = findDescendant(flow, "LuauFunctionParameters");
    if (!list) return [];
    return findAll(list, "LuauFunctionParameter").map((node) => ({
      name: this.text.slice(node.from, node.to).trim(),
      at: node.from - flow.from,
      to: node.to - flow.from,
    }));
  }
}

export function placeParts(entries: readonly ScopeEntry<Part>[], origin: number, parts: PlacedPart[]): void {
  for (const entry of entries) {
    if (entry.kind === "statement") parts.push({ at: origin + entry.at, part: entry.part });
    else if (entry.kind === "choose") for (const body of [entry.preamble, ...entry.bodies.map(({ entries }) => entries), entry.gather]) placeParts(body, origin, parts);
    else if (entry.kind !== "local") placeParts(entry.entries, origin, parts);
  }
}
