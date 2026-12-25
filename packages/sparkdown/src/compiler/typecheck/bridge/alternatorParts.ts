import type { SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  ALTERNATOR_CANDIDATES,
  alternatorArms,
  alternatorHeadNodes,
  headSeparator,
} from "../../syntax/alternators";
import { findChildByName } from "../../syntax/cstTraversal";
import { containerValueNodes, isTrivia } from "../../syntax/luauTreeHelpers";
import { containsUnreadToken, isExplicitRuleName, nodeNameSet } from "../../syntax/ruleNames";
import { enclosingUnclosedIslandEnd } from "../../syntax/storyBlocks";
import { LUAU_STATEMENTS } from "./LuauUnitNodes";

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

const BARE_ARGUMENTS = nodeNameSet([
  "LuauTable",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
]);

const ARM_ASSIGNMENTS = nodeNameSet([
  "LuauAssignmentOperation",
  "LuauSparkdownAssignmentOperation",
]);

export function contentNodes(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (!isTrivia(child)) children.push(child);
  }
  return children;
}

function endsCallable(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CALLABLES.has(last.name)) return true;
  if (CONTINUATIONS.has(last.name)) return endsCallable(contentNodes(last));
  return CALL_PARTS.has(last.name) && endsCallable(value.slice(0, -1));
}

function endsCalled(value: readonly SyntaxNode[]): boolean {
  const last = value[value.length - 1];
  if (!last) return false;
  if (CONTINUATIONS.has(last.name)) return endsCalled(contentNodes(last));
  if (isExplicitRuleName(last.name, "LuauAccessPath")) {
    const parts = contentNodes(last);
    return isExplicitRuleName(parts[parts.length - 1]?.lastChild?.name, "LuauFunctionCall");
  }
  if (isExplicitRuleName(last.name, "LuauChainedFunctionCall")) {
    const parts = contentNodes(last);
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

export interface ArmPartNodes {
  statement: boolean;
  nodes: SyntaxNode[];
  condition?: SyntaxNode[];
}

const isAttribute = (node: SyntaxNode): boolean => isExplicitRuleName(node.name, "LuauAttribute");

function isFunctionValue(node: SyntaxNode): boolean {
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  const content = findChildByName(node, `${node.name}_content`);
  return !content || !findChildByName(content, "LuauFunctionDeclarationName");
}

function unwrapNamedFunction(node: SyntaxNode): SyntaxNode[] {
  if (!isExplicitRuleName(node.name, "LuauAttributedFunctionValue")) return [node];
  const nodes = contentNodes(node);
  return nodes.some((child) => isExplicitRuleName(child.name, "LuauFunctionDefinition") && !isFunctionValue(child))
    ? nodes
    : [node];
}

function addToAttributes(last: ArmPartNodes, node: SyntaxNode, functionValues: boolean): boolean {
  if (last.nodes.length === 0 || !last.nodes.every(isAttribute)) return false;
  if (isAttribute(node)) {
    last.nodes.push(node);
    return true;
  }
  if (!isExplicitRuleName(node.name, "LuauFunctionDefinition")) return false;
  last.nodes.push(node);
  last.statement = !(functionValues && isFunctionValue(node));
  return true;
}

function addUntil(repeat: ArmPartNodes, until: SyntaxNode, functionValues: boolean): ArmPartNodes[] {
  repeat.nodes.push(until);
  if (containsUnreadToken(until)) return [];
  const [condition, ...after] = armParts(contentNodes(until), functionValues);
  if (!condition || condition.statement || after.length === 0) return [];
  repeat.condition = condition.nodes;
  return after;
}

export function armParts(nodes: readonly SyntaxNode[], functionValues = false): ArmPartNodes[] {
  const parts: ArmPartNodes[] = [];
  for (const node of functionValues ? nodes.flatMap(unwrapNamedFunction) : nodes) {
    const last = parts[parts.length - 1];
    if (last && addToAttributes(last, node, functionValues)) continue;
    if (
      last?.nodes.length === 1 &&
      isExplicitRuleName(last.nodes[0]!.name, "LuauRepeatLoop") &&
      isExplicitRuleName(node.name, "LuauUntilCondition")
    ) {
      parts.push(...addUntil(last, node, functionValues));
    } else if (ARM_ASSIGNMENTS.has(node.name)) {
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

export interface ArmNodes {
  from: number;
  to: number;
  nodes: SyntaxNode[];
}

export function armsOf(candidate: SyntaxNode, text: string): ArmNodes[] {
  const armsNode = alternatorArms(candidate);
  const content = armsNode?.getChild(`${armsNode.name}_content`) ?? null;
  const cut = enclosingUnclosedIslandEnd(candidate, text);
  const arms: ArmNodes[] = [];
  const open = (separator: SyntaxNode): ArmNodes => {
    const arm = { from: separator.to, to: separator.to, nodes: [] };
    arms.push(arm);
    return arm;
  };
  const lead = headSeparator(candidate);
  let arm = lead ? open(lead) : undefined;
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (cut !== undefined && child.from >= cut) break;
    if (child.name === "LuauAlternatorSeparator") {
      if (arm) arm.to = child.from;
      arm = open(child);
    } else if (arm) {
      arm.to = child.to;
      if (!isTrivia(child)) arm.nodes.push(child);
    }
  }
  return arms;
}

export function conditionNodesOf(candidate: SyntaxNode): SyntaxNode[] {
  const condition = getDescendent("LuauConditionalAlternatorCondition", candidate) ?? null;
  let owner = condition?.parent ?? null;
  while (owner && !ALTERNATOR_CANDIDATES.has(owner.name)) owner = owner.parent;
  if (condition && owner && owner.from === candidate.from && owner.name === candidate.name) {
    return containerValueNodes(condition);
  }
  return alternatorHeadNodes(candidate).filter((node) => !isTrivia(node));
}
