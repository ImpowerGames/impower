import type { SyntaxNode } from "@lezer/common";
import { holdsMenuOption } from "./alternators";
import { soleVariableName } from "./luauTreeHelpers";
import { EXPLICIT, FLOWS, childEndingWith, findWithin, scopeOf, VARIABLE_DEFINITION_CONTENT_NAMES, VARIABLE_DEFINITION_NAMES, assignmentListName, isBareDeclarationTarget, valueListAssignmentName } from "./declarations";
import { isExplicitRuleName } from "./ruleNames";
import { nodeNameSet } from "./ruleNames";

export const CHOOSE_BLOCKS = nodeNameSet(["LuauSparkdownChooseBlock"]);
export const THEN_CLAUSES = nodeNameSet(["LuauSparkdownChooseThenClause"]);
const CHOICES = nodeNameSet(["Choice"]);
const LABELS = nodeNameSet(["LabelAnchor", "LabelDeclarationName"]);
const LOCAL_FUNCTIONS = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionAttributes"]);
const FUNCTION_BODIES = nodeNameSet(["LuauFunctionBody", "LuauMethodDefinition"]);
const ACCESS_PATHS = nodeNameSet(["LuauAccessPath", "LuauSparkdownExplicitAccessPath"]);
const FOR_HEADER_ENDS = nodeNameSet([
  "LuauInKeyword",
  "LuauAssignmentOperation",
  "LuauSparkdownExplicitAssignmentOperation",
]);
const LOOP_CONDITIONS = nodeNameSet(["LuauForCondition", "LuauSparkdownExplicitLoopCondition"]);
const FOR_LOOPS = nodeNameSet(["LuauForLoop", "LuauSparkdownForLoop", "LuauSparkdownExplicitLoop"]);

const BLOCKS = nodeNameSet([
  "LuauIfBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauDoBlock",
  "LuauSparkdownDoBlock",
  "LuauSparkdownExplicitDoBlock",
  "LuauForLoop",
  "LuauSparkdownForLoop",
  "LuauWhileLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownExplicitLoop",
  "LuauRepeatLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownExplicitRepeatLoop",
]);

const ALTERNATORS = nodeNameSet([
  "LuauConditionalAlternatorBlock",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
]);

export type ReadText = (from: number, to: number) => string;

export interface PartName {
  name: string;
  at: number;
  to: number;
}

interface PartSpan {
  node: string;
  length: number;
  holdsOptions?: true;
}

export type Part = PartSpan &
  (
    | { kind: "flow"; parameters: readonly PartName[] }
    | { kind: "end" }
    | { kind: "label" }
    | { kind: "choice"; isLabeled: boolean }
    | { kind: "declaration"; names: readonly PartName[]; isFunction: boolean }
    | { kind: "bodies"; isThen: boolean; isLabeled: boolean; contentEnd: number; children: readonly PlacedPart[] }
    | { kind: "block"; loopNames: readonly string[]; loopFrom: number; children: readonly PlacedPart[] }
    | { kind: "alternator"; children: readonly PlacedPart[] }
    | { kind: "group"; children: readonly PlacedPart[] }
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

interface Before {
  container: SyntaxNode;
  children: readonly PlacedPart[];
}

type Place = "top" | "statements" | "block";

export function readParts(nodes: readonly SyntaxNode[], read: ReadText): PlacedPart[] {
  const reader = new PartReader(read);
  const parts: PlacedPart[] = [];
  for (const node of nodes) {
    const part = reader.part(node, "top");
    if (part) parts.push({ at: node.from, part });
  }
  return parts;
}

export function rereadParts(
  top: SyntaxNode,
  read: ReadText,
  window: ReparsedWindow,
  before: { top: SyntaxNode; parts: readonly PlacedPart[] },
): PlacedPart[] {
  return new PartReader(read, window).children(top, "top", 0, {
    container: before.top,
    children: before.parts,
  });
}

class PartReader {
  constructor(
    protected readonly read: ReadText,
    protected readonly window?: ReparsedWindow,
  ) {}

  children(container: SyntaxNode, place: Place, origin: number, before?: Before): PlacedPart[] {
    const parts: PlacedPart[] = [];
    const window = before && this.window;
    if (window) {
      for (const placed of before.children) {
        if (origin + placed.at + placed.part.length >= window.from) break;
        parts.push(placed);
      }
    }
    const first = window ? container.childAfter(window.from - 1) : container.firstChild;
    for (let child = first; child; child = child.nextSibling) {
      if (window && child.from > window.to) {
        const was = child.from - window.shift;
        if (childStartingAt(before.container, was, child.name)?.to === child.to - window.shift) {
          for (const { at, part } of before.children) {
            if (origin + at >= was) parts.push({ at: at + window.shift, part });
          }
          break;
        }
      }
      const part = this.part(child, place, before && this.sameOpening(child, origin, before));
      if (part) parts.push({ at: child.from - origin, part });
    }
    return parts;
  }

  part(node: SyntaxNode, place: Place, before?: Before): Part | null {
    const span = spanOf(node, place);
    if (place === "top") {
      if (FLOWS.has(node.name)) return { ...span, kind: "flow", parameters: this.parameters(node) };
      if (node.name === "LuauEndKeyword") return { ...span, kind: "end" };
    }
    if (LABELS.has(node.name)) return { ...span, kind: "label" };
    if (place === "block") {
      if (FUNCTION_BODIES.has(node.name)) return null;
    } else {
      if (CHOICES.has(node.name)) return { ...span, kind: "choice", isLabeled: isLabeled(node) };
      const isThen = THEN_CLAUSES.has(node.name);
      if (isThen || CHOOSE_BLOCKS.has(node.name)) {
        const content = childEndingWith(node, "_content");
        return {
          ...span,
          kind: "bodies",
          isThen,
          isLabeled: isLabeled(childEndingWith(node, "_begin")),
          contentEnd: (content ?? node).to - node.from,
          children: this.contentChildren(node, content, before),
        };
      }
      if (EXPLICIT.has(node.name)) {
        const children = this.contentChildren(node, childEndingWith(node, "_content"), before);
        return partOver(span, "group", children);
      }
    }
    if (BLOCKS.has(node.name)) {
      const condition = forCondition(node);
      return {
        ...span,
        kind: "block",
        loopNames: condition ? forVariables(condition, this.read) : [],
        loopFrom: condition ? condition.to - node.from : 0,
        children: this.children(node, "block", node.from, before),
      };
    }
    if (LOCAL_FUNCTIONS.has(node.name)) {
      const name = scopeOf(node, this.read) === "local" ? findWithin(node, "LuauFunctionName") : undefined;
      return name ? { ...span, kind: "declaration", names: [this.named(name, node)], isFunction: true } : null;
    }
    if (VARIABLE_DEFINITION_NAMES.has(node.name)) {
      if (scopeOf(node, this.read) !== "local") return null;
      const names = declaredNameNodes(node).map((name) => this.named(name, node));
      return names.length > 0 ? { ...span, kind: "declaration", names, isFunction: false } : null;
    }
    if (place === "block") return this.wrapper(node, span, "group", before);
    return ALTERNATORS.has(node.name) ? this.wrapper(node, span, "alternator", before) : null;
  }

  protected wrapper(
    node: SyntaxNode,
    span: PartSpan,
    kind: "group" | "alternator",
    before: Before | undefined,
  ): Part | null {
    const children = this.children(node, "block", node.from, before);
    return partOver(span, kind, children);
  }

  protected contentChildren(
    node: SyntaxNode,
    content: SyntaxNode | undefined,
    before: Before | undefined,
  ): PlacedPart[] {
    if (!content) return [];
    const container = before && childEndingWith(before.container, "_content");
    return this.children(
      content,
      "statements",
      node.from,
      container && { container, children: before.children },
    );
  }

  protected sameOpening(node: SyntaxNode, origin: number, before: Before): Before | undefined {
    if (!this.window || node.from >= this.window.from) return undefined;
    const placed = before.children.find(({ at }) => origin + at >= node.from);
    if (!placed || origin + placed.at !== node.from || placed.part.node !== node.name) return undefined;
    if (!("children" in placed.part)) return undefined;
    const container = childStartingAt(before.container, node.from, node.name);
    return container ? { container, children: placed.part.children } : undefined;
  }

  protected parameters(flow: SyntaxNode): PartName[] {
    const list = findWithin(flow, "LuauFunctionParameters");
    return list ? allWithin(list, "LuauFunctionParameter").map((node) => this.named(node, flow)) : [];
  }

  protected named(name: SyntaxNode, owner: SyntaxNode): PartName {
    return {
      name: this.read(name.from, name.to).trim(),
      at: name.from - owner.from,
      to: name.to - owner.from,
    };
  }
}

function spanOf(node: SyntaxNode, place: Place): PartSpan {
  const span: PartSpan = { node: node.name, length: node.to - node.from };
  if (place === "statements" && holdsMenuOption(node)) span.holdsOptions = true;
  return span;
}

function partOver(
  span: PartSpan,
  kind: "group" | "alternator",
  children: readonly PlacedPart[],
): Part | null {
  return children.length > 0 || span.holdsOptions ? { ...span, kind, children } : null;
}

function isLabeled(node: SyntaxNode | undefined): boolean {
  return node !== undefined && findWithin(node, "LabelDeclarationName") !== undefined;
}

function childStartingAt(container: SyntaxNode, from: number, name: string): SyntaxNode | null {
  const child = container.childAfter(from);
  return child && child.from === from && child.name === name ? child : null;
}

function allWithin(node: SyntaxNode, name: string, found: SyntaxNode[] = []): SyntaxNode[] {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) found.push(child);
    allWithin(child, name, found);
  }
  return found;
}

function forCondition(node: SyntaxNode): SyntaxNode | null {
  if (!FOR_LOOPS.has(node.name)) return null;
  const begin = childEndingWith(node, "_begin");
  if (!begin || !findWithin(begin, "LuauForKeyword")) return null;
  const condition = childEndingWith(node, "_content")?.firstChild;
  return condition && LOOP_CONDITIONS.has(condition.name) ? condition : null;
}

function forVariables(condition: SyntaxNode, read: ReadText): string[] {
  const names: string[] = [];
  const content = childEndingWith(condition, "_content");
  for (let part = content?.firstChild; part; part = part.nextSibling) {
    if (FOR_HEADER_ENDS.has(part.name)) break;
    if (!ACCESS_PATHS.has(part.name)) continue;
    const variable = findWithin(part, "LuauVariable");
    const path = childEndingWith(part, "_content");
    if (!variable || !path) continue;
    const name = read(variable.from, variable.to);
    if (read(path.from, path.to).trim() === name) names.push(name);
  }
  return names;
}

function declaredNameNodes(node: SyntaxNode): SyntaxNode[] {
  const names: SyntaxNode[] = [];
  for (let content = node.firstChild; content; content = content.nextSibling) {
    if (!VARIABLE_DEFINITION_CONTENT_NAMES.has(content.name)) continue;
    for (let inner = content.firstChild; inner; inner = inner.nextSibling) {
      const bare = isExplicitRuleName(inner.name, "LuauAccessPath") ? soleVariableName(inner) : null;
      if (bare && isBareDeclarationTarget(bare)) {
        names.push(bare);
        continue;
      }
      if (
        !isExplicitRuleName(inner.name, "LuauVariableAssignment") ||
        valueListAssignmentName(inner)
      ) {
        continue;
      }
      const nameNode = assignmentListName(inner);
      if (nameNode) names.push(nameNode);
    }
  }
  return names;
}
