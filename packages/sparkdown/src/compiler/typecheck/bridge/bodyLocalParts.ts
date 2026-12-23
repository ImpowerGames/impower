import type { SyntaxNode } from "@lezer/common";
import { FLOWS } from "../../syntax/declarations";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { LUAU_STATEMENTS } from "./LuauUnitNodes";
import { findAll, findDescendant, type LineIndex } from "./luauLexUtils";
import {
  holdsFunction,
  isAlternator,
  readArmScopes,
  readClosures,
  readStatementScopes,
  type ScopeEntry,
  type StatementScopes,
} from "./statementScopes";
import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";

export interface ParameterName {
  name: string;
  at: number;
  to: number;
}

interface PartSpan {
  node: string;
  length: number;
}

export type Part = PartSpan &
  (
    | { kind: "flow"; parameters: readonly ParameterName[] }
    | { kind: "end" }
    | { kind: "condition" }
    | ({ kind: "statement" } & Readonly<StatementScopes<Part>>)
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
  top: SyntaxNode,
  text: string,
  index: LineIndex,
  window: ReparsedWindow,
  before: { top: SyntaxNode; parts: readonly PlacedPart[] },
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
  for (let child = top.childAfter(window.from - 1); child; child = child.nextSibling) {
    if (child.from > window.to) {
      const was = child.from - window.shift;
      if (childStartingAt(before.top, was, child.name)?.to === child.to - window.shift) {
        for (const { at, part } of before.parts) {
          if (at >= was) parts.push({ at: at + window.shift, part });
        }
        break;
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
    if (FLOWS.has(node.name)) return { ...span, kind: "flow", parameters: this.parameters(node) };
    if (node.name === "LuauEndKeyword") return { ...span, kind: "end" };
    if (!LUAU_STATEMENTS.has(node.name) && !isAlternator(node) && !holdsFunction(node, this.text)) return null;
    const part = this.part(node, before);
    return part.kind === "statement" && part.entries.length === 0 && part.closureReads.length === 0 ? null : part;
  }

  protected part(node: SyntaxNodeLike, before?: PartsAt): Part {
    const kept = before && this.kept(node, before);
    if (kept) return kept;
    const span: PartSpan = { node: node.name, length: node.to - node.from };
    if (isExplicitRuleName(node.name, "LuauUntilCondition")) return { ...span, kind: "condition" };
    const within = before && this.partsWithin(node, before);
    const partOf = (child: SyntaxNodeLike) => this.part(child, within);
    if (LUAU_STATEMENTS.has(node.name)) {
      return { ...span, kind: "statement", ...readStatementScopes(node, this.text, this.index, partOf) };
    }
    return {
      ...span,
      kind: "statement",
      entries: isAlternator(node) ? readArmScopes(node, node.from, this.text, partOf) : [],
      closureReads: readClosures(node, this.text, this.index),
    };
  }

  protected kept(node: SyntaxNodeLike, before: PartsAt): Part | undefined {
    const { window } = this;
    if (!window) return undefined;
    const shift = node.to < window.from ? 0 : node.from > window.to ? window.shift : undefined;
    if (shift === undefined) return undefined;
    const part = before.get(node.from - shift);
    return part?.node === node.name && part.length === node.to - node.from ? part : undefined;
  }

  protected partsWithin(node: SyntaxNodeLike, before: PartsAt): PartsAt | undefined {
    const opening = this.window && node.from < this.window.from ? before.get(node.from) : undefined;
    if (opening?.kind !== "statement" || opening.node !== node.name) return undefined;
    const parts = new Map<number, Part>();
    placeParts(opening.entries, node.from, parts);
    return parts;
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

function placeParts(entries: readonly ScopeEntry<Part>[], origin: number, parts: Map<number, Part>): void {
  for (const entry of entries) {
    if (entry.kind === "statement") parts.set(origin + entry.at, entry.part);
    else if (entry.kind === "choose") for (const body of [...entry.bodies, entry.gather]) placeParts(body, origin, parts);
    else if (entry.kind !== "local") placeParts(entry.entries, origin, parts);
  }
}

function childStartingAt(container: SyntaxNode, from: number, name: string): SyntaxNode | null {
  const child = container.childAfter(from);
  return child && child.from === from && child.name === name ? child : null;
}
