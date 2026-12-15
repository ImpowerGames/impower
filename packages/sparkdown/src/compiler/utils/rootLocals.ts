import type { SyntaxNode } from "@lezer/common";
import {
  EXPLICIT,
  FLOWS,
  childEndingWith,
  scopeOf,
  statementsOf,
} from "./declarationOnly";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getDescendents } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendents";
import { isExplicitRuleName } from "./explicitRuleNames";
import { nodeNameSet } from "./nodeNameSet";
import {
  VARIABLE_DEFINITION_CONTENT_NAMES,
  VARIABLE_DEFINITION_NAMES,
  assignmentListName,
  isBareDeclarationTarget,
  valueListAssignmentName,
} from "./variableDefinitionNames";
import { soleVariableName } from "../lint/luauTree";

export const ROOT_ONLY = "only";

export const ROOT_IN_BLOCK = "inBlock";

export const ROOT_NONE = "none";

export const ROOT_MAYBE = "maybe";

export const CHOOSE_BLOCKS = nodeNameSet(["LuauSparkdownChooseBlock"]);
export const THEN_CLAUSES = nodeNameSet(["LuauSparkdownChooseThenClause"]);
const CHOICES = nodeNameSet(["Choice"]);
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

interface RootDeclaration {
  at: number;
  parameter?: boolean;
  visibleFrom: number;
  hidden: readonly Range[];
  certainTo: number;
  flow: number;
}

interface Range {
  from: number;
  to: number;
}

interface Reach {
  hidden: readonly Range[];
  certainTo: number;
  pending: readonly Range[];
}

const EVERYWHERE: Reach = { hidden: [], certainTo: Number.POSITIVE_INFINITY, pending: [] };

interface Flow {
  from: number;
  to: number;
  parent: number;
}

export class RootLocals {
  protected readonly declarations = new Map<string, RootDeclaration[]>();
  protected readonly flows: Flow[] = [];
  protected readonly blocks: { from: number; to: number }[] = [];
  protected readonly blockDeclarations = new Map<string, { from: number; to: number }[]>();

  constructor(top: SyntaxNode, read: (from: number, to: number) => string) {
    const open: number[] = [];
    for (let node = top.firstChild; node; node = node.nextSibling) {
      if (FLOWS.has(node.name)) {
        this.flows.push({
          from: node.from,
          to: Number.POSITIVE_INFINITY,
          parent: open[open.length - 1] ?? -1,
        });
        open.push(this.flows.length - 1);
        const params = getDescendent("LuauFunctionParameters", node);
        for (const param of params ? getDescendents("LuauFunctionParameter", params) : []) {
          this.add(read(param.from, param.to).trim(), {
            at: param.from,
            visibleFrom: param.to,
            hidden: [],
            certainTo: Number.POSITIVE_INFINITY,
            flow: this.flows.length - 1,
            parameter: true,
          });
        }
      } else if (node.name === "LuauEndKeyword") {
        const flow = open.pop();
        if (flow !== undefined) this.flows[flow]!.to = node.to;
      } else {
        this.collect(node, open[open.length - 1] ?? -1, EVERYWHERE, read);
      }
    }
  }

  answer(name: string, at: number): string {
    if (this.inBlock(at)) return ROOT_IN_BLOCK;
    return this.answerIgnoringBlocks(name, at);
  }

  answerIgnoringBlocks(name: string, at: number): string {
    const list = this.declarations.get(name);
    if (!list) return "";
    const around = this.flowsAround(at);
    let maybe = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const declaration = list[i]!;
      if (visibleAt(declaration, at, around)) {
        if (at <= declaration.certainTo) return ordinal(list, i);
        maybe = true;
      }
    }
    return maybe ? ROOT_MAYBE : ROOT_NONE;
  }

  declarationOf(name: string, at: number): number | null {
    const list = this.declarations.get(name);
    if (!list) return null;
    const around = this.flowsAround(at);
    for (let i = list.length - 1; i >= 0; i--) {
      if (visibleAt(list[i]!, at, around)) return list[i]!.at;
    }
    return null;
  }

  declared(name: string, at: number): string {
    const list = this.declarations.get(name);
    if (!list) return "";
    const i = list.findIndex((declaration) => declaration.at === at);
    if (i < 0) return "";
    return ordinal(list, i);
  }

  flowLocals(flowFrom: number): string[] {
    const flow = this.flows.findIndex(({ from }) => from === flowFrom);
    if (flow < 0) return [];
    const names: string[] = [];
    for (const [name, list] of this.declarations) {
      if (list.some((declaration) => declaration.flow === flow && !declaration.parameter)) names.push(name);
    }
    return names;
  }

  blockLocal(name: string, at: number): boolean {
    return this.blockDeclarations.get(name)?.some(({ from, to }) => from <= at && at <= to) ?? false;
  }

  protected inBlock(at: number): boolean {
    let lo = 0;
    let hi = this.blocks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const block = this.blocks[mid]!;
      if (at < block.from) hi = mid - 1;
      else if (at > block.to) lo = mid + 1;
      else return true;
    }
    return false;
  }

  protected flowsAround(at: number): Set<number> {
    const around = new Set<number>();
    let lo = 0;
    let hi = this.flows.length - 1;
    let last = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.flows[mid]!.from <= at) {
        last = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    for (let flow = last; flow >= 0; flow = this.flows[flow]!.parent) {
      if (at <= this.flows[flow]!.to) around.add(flow);
    }
    return around;
  }

  protected add(name: string, declaration: RootDeclaration): void {
    const list = this.declarations.get(name);
    if (list) {
      list.push(declaration);
    } else {
      this.declarations.set(name, [declaration]);
    }
  }

  protected collect(
    node: SyntaxNode,
    flow: number,
    reach: Reach,
    read: (from: number, to: number) => string,
  ): void {
    if (EXPLICIT.has(node.name)) {
      const content = childEndingWith(node, "_content");
      for (const statement of content ? statementsOf(content) : []) {
        this.collect(statement, flow, reach, read);
      }
      return;
    }
    if (CHOOSE_BLOCKS.has(node.name) || THEN_CLAUSES.has(node.name)) {
      this.collectBodies(node, flow, reach, read);
      return;
    }
    if (BLOCKS.has(node.name)) {
      this.blocks.push({ from: node.from, to: node.to });
      this.collectBlock(node, read);
      return;
    }
    if (LOCAL_FUNCTIONS.has(node.name)) {
      const nameNode = getDescendent("LuauFunctionName", node);
      if (nameNode && scopeOf(node, read) === "local") {
        this.add(read(nameNode.from, nameNode.to).trim(), {
          at: nameNode.from,
          visibleFrom: node.to,
          hidden: reach.hidden,
          certainTo: reach.certainTo,
          flow,
        });
      }
      return;
    }
    if (!VARIABLE_DEFINITION_NAMES.has(node.name)) return;
    if (scopeOf(node, read) !== "local") return;
    for (const nameNode of declaredNameNodes(node)) {
      this.add(read(nameNode.from, nameNode.to).trim(), {
        at: nameNode.from,
        visibleFrom: node.to,
        hidden: reach.hidden,
        certainTo: reach.certainTo,
        flow,
      });
    }
  }

  protected collectBlock(block: SyntaxNode, read: (from: number, to: number) => string): void {
    const condition = forCondition(block);
    if (condition) {
      for (const name of forVariables(condition, read)) {
        this.declareInBlock(name, condition.to, block.to);
      }
    }
    this.collectBlockPart(block, block, read);
  }

  protected declareInBlock(name: string, from: number, to: number): void {
    const list = this.blockDeclarations.get(name);
    if (list) list.push({ from, to });
    else this.blockDeclarations.set(name, [{ from, to }]);
  }

  protected collectBlockPart(
    node: SyntaxNode,
    block: SyntaxNode,
    read: (from: number, to: number) => string,
  ): void {
    const declare = (name: string, from: number, to: number) => this.declareInBlock(name, from, to);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (FUNCTION_BODIES.has(child.name)) continue;
      if (BLOCKS.has(child.name)) {
        this.collectBlock(child, read);
        continue;
      }
      if (LOCAL_FUNCTIONS.has(child.name)) {
        const nameNode = getDescendent("LuauFunctionName", child);
        if (nameNode && scopeOf(child, read) === "local") {
          declare(read(nameNode.from, nameNode.to).trim(), nameNode.to, block.to);
        }
        continue;
      }
      if (VARIABLE_DEFINITION_NAMES.has(child.name)) {
        if (scopeOf(child, read) === "local") {
          for (const nameNode of declaredNameNodes(child)) {
            declare(read(nameNode.from, nameNode.to).trim(), child.to, block.to);
          }
        }
        continue;
      }
      this.collectBlockPart(child, block, read);
    }
  }

  protected collectBodies(
    node: SyntaxNode,
    flow: number,
    reach: Reach,
    read: (from: number, to: number) => string,
  ): void {
    const content = childEndingWith(node, "_content");
    if (!content) return;
    let first: SyntaxNode | null = null;
    let choicesEnd = content.to;
    for (let child = content.firstChild; child; child = child.nextSibling) {
      if (!first && CHOICES.has(child.name)) first = child;
      if (THEN_CLAUSES.has(child.name)) choicesEnd = child.from;
    }
    const preamble: Reach = first
      ? { ...reach, pending: [...reach.pending, { from: first.from, to: choicesEnd }] }
      : reach;
    const deferred: Reach = {
      hidden: [...reach.hidden, ...reach.pending],
      certainTo: reach.pending.length > 0 ? Math.min(reach.certainTo, content.to) : reach.certainTo,
      pending: [],
    };
    let inChoice = false;
    for (let child = content.firstChild; child; child = child.nextSibling) {
      if (CHOICES.has(child.name)) {
        inChoice = true;
        continue;
      }
      if (!inChoice) {
        this.collect(child, flow, preamble, read);
        continue;
      }
      let next: SyntaxNode | null = child.nextSibling;
      while (next && !CHOICES.has(next.name)) next = next.nextSibling;
      this.collect(
        child,
        flow,
        THEN_CLAUSES.has(child.name)
          ? deferred
          : {
              hidden: next ? [...deferred.hidden, { from: next.from, to: choicesEnd }] : deferred.hidden,
              certainTo: Math.min(deferred.certainTo, next ? next.from : content.to),
              pending: [],
            },
        read,
      );
    }
  }
}

function visibleAt(declaration: RootDeclaration, at: number, around: Set<number>): boolean {
  return (
    declaration.visibleFrom <= at &&
    !declaration.hidden.some(({ from, to }) => from < at && at <= to) &&
    (declaration.flow < 0 || around.has(declaration.flow))
  );
}

function ordinal(list: readonly RootDeclaration[], i: number): string {
  return list.length === 1 || (list[i]!.flow >= 0 && list.every(({ flow }) => flow >= 0))
    ? ROOT_ONLY
    : String(i + 1);
}

function hasDescendentName(node: SyntaxNode, name: string): boolean {
  if (node.name === name) return true;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (hasDescendentName(child, name)) return true;
  }
  return false;
}

function forCondition(node: SyntaxNode): SyntaxNode | null {
  if (!FOR_LOOPS.has(node.name)) return null;
  const begin = childEndingWith(node, "_begin");
  if (!begin || !hasDescendentName(begin, "LuauForKeyword")) return null;
  const condition = childEndingWith(node, "_content")?.firstChild;
  return condition && LOOP_CONDITIONS.has(condition.name) ? condition : null;
}

function forVariables(
  condition: SyntaxNode,
  read: (from: number, to: number) => string,
): string[] {
  const names: string[] = [];
  const content = childEndingWith(condition, "_content");
  for (let part = content?.firstChild; part; part = part.nextSibling) {
    if (FOR_HEADER_ENDS.has(part.name)) break;
    if (!ACCESS_PATHS.has(part.name)) continue;
    const variable = getDescendent("LuauVariable", part);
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
