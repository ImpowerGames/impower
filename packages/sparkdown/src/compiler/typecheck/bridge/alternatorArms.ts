import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { ALTERNATOR_CANDIDATES, alternatorArms, alternatorHeadNodes, headSeparator } from "../../syntax/alternators";
import { findChildByName } from "../../syntax/cstTraversal";
import { containerValueNodes, isTrivia } from "../../syntax/luauTreeHelpers";
import { isExplicitRuleName, nodeNameSet, STATEMENT_SEPARATOR } from "../../syntax/ruleNames";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";
import {
  AstExprCall,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownSequentialAlternator,
  AstStatBlock,
  AstStatLocal,
  AstStatLocalFunction,
  AstStatSparkdownExplicit,
  type AstLocal,
  type AstNode,
  type VisibleLocals,
} from "../luau/Ast";
import { LUAU_STATEMENTS } from "./LuauUnitNodes";
import { LuauDocumentCache } from "./luauDocumentCache";
import { readLuauExpression } from "./readLuauAst";
import { readLuauBlock } from "./readLuauUnits";

export function bareContentChildren(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isTrivia(child)) children.push(child);
  }
  return children;
}

const CONTINUATIONS = nodeNameSet([
  "LuauArithmeticOperation",
  "LuauCompareOperation",
  "LuauConcatOperation",
  "LuauLogicalOperation",
  "LuauTypeCastOperation",
]);

const CALLABLES = nodeNameSet([
  "LuauAccessPath",
  "LuauParenthetical",
  "LuauGenericsInstantiation",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);

const CALL_PARTS = nodeNameSet([
  "LuauParenthetical",
  "LuauTable",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauGenericsInstantiation",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);

function endsCallable(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CALLABLES.has(last.name)) return true;
  if (CONTINUATIONS.has(last.name)) return endsCallable(bareContentChildren(last));
  return CALL_PARTS.has(last.name) && endsCallable(value.slice(0, -1));
}

const BARE_ARGUMENTS = nodeNameSet([
  "LuauTable",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
]);

function endsCalled(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CONTINUATIONS.has(last.name)) return endsCalled(bareContentChildren(last));
  if (isExplicitRuleName(last.name, "LuauAccessPath")) {
    const parts = bareContentChildren(last);
    return isExplicitRuleName(parts[parts.length - 1]?.lastChild?.name, "LuauFunctionCall");
  }
  if (isExplicitRuleName(last.name, "LuauChainedFunctionCall")) {
    const parts = bareContentChildren(last);
    return parts[parts.length - 1]?.name !== "LuauFunctionAccessor";
  }
  return (
    (isExplicitRuleName(last.name, "LuauParenthetical") || BARE_ARGUMENTS.has(last.name)) &&
    endsCallable(value.slice(0, -1))
  );
}

export function continuesValue(value: readonly SyntaxNode[], node: SyntaxNode): boolean {
  if (CONTINUATIONS.has(node.name)) return true;
  if (!CALL_PARTS.has(node.name) || !endsCallable(value)) return false;
  return !BARE_ARGUMENTS.has(node.name) || !endsCalled(value);
}

const ARM_ASSIGNMENTS = nodeNameSet([
  "LuauAssignmentOperation",
  "LuauSparkdownAssignmentOperation",
]);
export const SEQUENTIAL_ALTERNATORS = nodeNameSet([
  "LuauSequentialAlternatorBlock",
  "LuauSequentialAlternatorLineStart",
  "LuauSparkdownSequentialAlternatorBlock",
]);

function isArmAssignment(node: SyntaxNode): boolean {
  return ARM_ASSIGNMENTS.has(node.name);
}

function isAttribute(node: SyntaxNode): boolean {
  return isExplicitRuleName(node.name, "LuauAttribute");
}

export function isFunctionValue(node: SyntaxNode): boolean {
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  const begin = findChildByName(node, `${node.name}_begin`);
  if (begin && getDescendent("LuauScopeModifier", begin)) return false;
  const content = findChildByName(node, `${node.name}_content`);
  return !content || !findChildByName(content, "LuauFunctionDeclarationName");
}

export interface ArmPart {
  statement: boolean;
  nodes: SyntaxNode[];
}

export function armParts(nodes: readonly SyntaxNode[], functionValues = false): ArmPart[] {
  const parts: ArmPart[] = [];
  for (const node of nodes) {
    if (node.name === STATEMENT_SEPARATOR) continue;
    const last = parts[parts.length - 1];
    const attributed =
      last &&
      last.nodes.length > 0 &&
      last.nodes.every(isAttribute) &&
      isExplicitRuleName(node.name, "LuauFunctionDefinition");
    if (attributed) {
      last.nodes.push(node);
      last.statement = !(functionValues && isFunctionValue(node));
    } else if (isArmAssignment(node)) {
      parts.push({ statement: false, nodes: containerValueNodes(node) });
    } else if (functionValues && isFunctionValue(node)) {
      parts.push({ statement: false, nodes: [node] });
    } else if (LUAU_STATEMENTS.has(node.name)) {
      parts.push({ statement: true, nodes: [node] });
    } else if (last && !last.statement && continuesValue(last.nodes, node)) {
      last.nodes.push(node);
    } else {
      parts.push({ statement: false, nodes: [node] });
    }
  }
  return parts;
}

export function armNodesOf(candidate: SyntaxNode, text: string): SyntaxNode[][] {
  const isCandidate = ALTERNATOR_CANDIDATES.has(candidate.name);
  const armsNode = isCandidate ? alternatorArms(candidate) : null;
  const content = isCandidate
    ? (armsNode?.getChild(`${armsNode.name}_content`) ?? null)
    : findChildByName(candidate, `${candidate.name}_content`);
  const arms: SyntaxNode[][] = [];
  let nodes: SyntaxNode[] = [];
  let inArm = isCandidate && headSeparator(candidate) !== null;
  const cut = enclosingUnclosedIslandEnd(candidate, text);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (cut !== undefined && child.from >= cut) break;
    if (child.name === "LuauAlternatorSeparator") {
      if (inArm) arms.push(nodes);
      nodes = [];
      inArm = true;
    } else if (inArm && !isTrivia(child)) {
      nodes.push(child);
    }
  }
  arms.push(nodes);
  return arms;
}

export function valuedConditionNodes(candidate: SyntaxNode): SyntaxNode[] {
  const condNode = getDescendent("LuauConditionalAlternatorCondition", candidate) ?? null;
  let owner = condNode?.parent ?? null;
  while (owner && !ALTERNATOR_CANDIDATES.has(owner.name)) owner = owner.parent;
  if (condNode && owner && owner.from === candidate.from && owner.name === candidate.name) {
    return containerValueNodes(condNode);
  }
  return alternatorHeadNodes(candidate).filter((node) => !isTrivia(node));
}

export type AstAlternator = AstExprSparkdownSequentialAlternator | AstExprSparkdownConditionalAlternator;

export function isAlternatorAst(node: AstNode): node is AstAlternator {
  return node instanceof AstExprSparkdownSequentialAlternator || node instanceof AstExprSparkdownConditionalAlternator;
}

export interface AlternatorScope {
  from: number;
  to: number;
  parts: AstNode[];
  written: AstNode[];
}

function armLocals(block: AstStatBlock): AstLocal[] {
  return block.body.flatMap((written) => {
    const stat = written instanceof AstStatSparkdownExplicit ? written.statement : written;
    if (stat instanceof AstStatLocal) return stat.vars;
    return stat instanceof AstStatLocalFunction ? [stat.name] : [];
  });
}

function isUntilOf(part: ArmPart, loop: ArmPart | undefined): boolean {
  return (
    part.statement &&
    !!loop?.statement &&
    isExplicitRuleName(part.nodes[0]?.name, "LuauUntilCondition") &&
    isExplicitRuleName(loop.nodes[loop.nodes.length - 1]?.name, "LuauRepeatLoop")
  );
}

function writtenParts(nodes: readonly SyntaxNode[]): ArmPart[] {
  const parts: ArmPart[] = [];
  for (const part of armParts(nodes, true)) {
    const last = parts[parts.length - 1];
    if (part.nodes.length === 0) continue;
    if (isUntilOf(part, last)) last!.nodes.push(...part.nodes);
    else parts.push(part);
  }
  return parts;
}

export function readAlternatorScopes(
  alternator: AstAlternator,
  text: string,
  cache: LuauDocumentCache = new LuauDocumentCache(),
): AlternatorScope[] {
  const candidate = alternator.source.node as SyntaxNode | undefined;
  if (!candidate) return [];
  const scopes: AlternatorScope[] = [];
  const readScope = (nodes: readonly SyntaxNode[]) => {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!first || !last) return;
    const scope: AlternatorScope = { from: first.from, to: last.to, parts: [], written: [] };
    const locals = new Map(alternator.visible.locals);
    const visible: VisibleLocals = { locals, functionDepth: alternator.visible.functionDepth };
    const parts = writtenParts(nodes);
    for (const [k, part] of parts.entries()) {
      if (part.statement) {
        const { root } = readLuauBlock(part.nodes, text, false, { visible }, cache);
        for (const local of armLocals(root)) locals.set(local.name, local);
        scope.parts.push(root);
        scope.written.push(root);
        continue;
      }
      const { expr } = readLuauExpression(part.nodes, text, cache, visible);
      if (k === parts.length - 1 || expr instanceof AstExprCall) scope.parts.push(expr);
      scope.written.push(expr);
    }
    if (scope.parts.length > 0) scopes.push(scope);
  };
  if (!SEQUENTIAL_ALTERNATORS.has(candidate.name)) readScope(valuedConditionNodes(candidate));
  for (const nodes of armNodesOf(candidate, text)) readScope(nodes);
  return scopes;
}
