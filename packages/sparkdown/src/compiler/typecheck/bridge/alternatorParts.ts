import type { SyntaxNode } from "@lezer/common";
import {
  alternatorArms,
  alternatorHeadNodes,
  headSeparator,
} from "../../syntax/alternators";
import { containerValueNodes, isTrivia } from "../../syntax/luauTreeHelpers";
import { ATTRIBUTES, commaLineBreakValue, containsUnreadToken, isExplicitRuleName, isListCommaName, nodeNameSet, STATEMENT_SEPARATOR } from "../../syntax/ruleNames";
import { enclosingUnclosedIslandEnd, REPEAT_LOOPS } from "../../syntax/storyBlocks";
import { isFunctionValue, LUAU_STATEMENTS } from "./LuauUnitNodes";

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

const ASSIGNMENTS = nodeNameSet(["LuauReassignment"]);

const ARMS_CONTENT = nodeNameSet(["LuauAlternatorArms_content"]);

const ARM_SEPARATOR = "LuauAlternatorSeparator";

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

function valueEnd(nodes: readonly SyntaxNode[], from: number): number {
  let i = from + 1;
  while (i < nodes.length && (continuesValue(nodes.slice(from, i), nodes[i]!) || lacksOperand(nodes[i]!))) i++;
  return i;
}

const lacksOperand = (node: SyntaxNode): boolean => isExplicitRuleName(node.name, "LuauOperatorMissingOperand");

export interface ArmPartNodes {
  statement: boolean;
  nodes: SyntaxNode[];
  semicolon?: SyntaxNode;
  ownOfLast?: SyntaxNode[];
}

const isAttribute = (node: SyntaxNode): boolean => ATTRIBUTES.has(node.name);

function unwrapNamedFunction(node: SyntaxNode): SyntaxNode[] {
  if (!isExplicitRuleName(node.name, "LuauAttributedFunctionValue")) return [node];
  const nodes = contentNodes(node);
  return nodes.some(isFunctionValue) ? [node] : nodes;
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
  const content = contentNodes(until);
  const [condition] = armParts(content, functionValues);
  if (!condition || condition.statement) return [];
  const end = valueEnd(content, 0);
  if (end === content.length) return [];
  repeat.ownOfLast = content.slice(0, end);
  return armParts(content.slice(end), functionValues);
}

function addAssignment(parts: ArmPartNodes[], node: SyntaxNode): void {
  const part: ArmPartNodes = { statement: true, nodes: [node] };
  parts.push(part);
  const content = contentNodes(node);
  let i = content.findIndex(({ name }) => ARM_ASSIGNMENTS.has(name));
  if (i < 0 || containsUnreadToken(node)) return;
  let value = contentNodes(content[i]!).filter(({ name }) => name !== "LuauAssignmentOperator");
  while (++i < content.length) {
    const next = content[i]!;
    if (isListCommaName(next.name)) {
      const carried = commaLineBreakValue(next);
      value = carried ? [carried] : [];
    } else if (value.length === 0 || continuesValue(value, next)) value.push(next);
    else break;
  }
  if (i === content.length) return;
  const begin = node.getChild(`${node.name}_begin`);
  part.ownOfLast = [...(begin ? [begin] : []), ...content.slice(0, i)];
  parts.push(...armParts(content.slice(i), true));
}

export function armParts(nodes: readonly SyntaxNode[], functionValues = false): ArmPartNodes[] {
  const parts: ArmPartNodes[] = [];
  for (const node of functionValues ? nodes.flatMap(unwrapNamedFunction) : nodes) {
    if (node.name === STATEMENT_SEPARATOR) continue;
    const before = parts[parts.length - 1];
    const last = before?.semicolon ? undefined : before;
    if (last && node.name === "LuauSemicolonSeparator") {
      last.semicolon = node;
      continue;
    }
    if (last && addToAttributes(last, node, functionValues)) continue;
    if (
      last?.nodes.length === 1 &&
      REPEAT_LOOPS.has(last.nodes[0]!.name) &&
      isExplicitRuleName(node.name, "LuauUntilCondition")
    ) {
      parts.push(...addUntil(last, node, functionValues));
    } else if (ARM_ASSIGNMENTS.has(node.name)) {
      parts.push({ statement: false, nodes: containerValueNodes(node) });
    } else if (functionValues && isFunctionValue(node)) {
      parts.push({ statement: false, nodes: [node] });
    } else if (functionValues && ASSIGNMENTS.has(node.name)) {
      addAssignment(parts, node);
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

const mayContinuePart = ({ name }: SyntaxNode): boolean =>
  CALL_PARTS.has(name) || CONTINUATIONS.has(name) || isExplicitRuleName(name, "LuauUntilCondition");

function partUpTo(last: SyntaxNode): SyntaxNode[] {
  const nodes = [last];
  for (let node = last.prevSibling; node && node.name !== ARM_SEPARATOR; node = node.prevSibling) {
    if (isTrivia(node)) continue;
    nodes.push(node);
    if (!mayContinuePart(node)) break;
  }
  return nodes.reverse();
}

function partsAround(node: SyntaxNode): ArmPartNodes[] {
  if (node.name === ARM_SEPARATOR) return [];
  const content = node.parent;
  if (content && ARMS_CONTENT.has(content.name)) return armParts(partUpTo(node), true);
  const statement = content?.parent;
  if (!statement?.parent || !ARMS_CONTENT.has(statement.parent.name)) return [];
  if (ASSIGNMENTS.has(statement.name)) return armParts([statement], true);
  return isExplicitRuleName(statement.name, "LuauUntilCondition") ? armParts(partUpTo(statement), true) : [];
}

export function startsNextArmPart(token: SyntaxNode): boolean {
  let node = token;
  while (node.parent?.from === token.from) node = node.parent;
  return partsAround(node)
    .slice(1)
    .some(({ nodes }) => nodes[0]?.from === token.from);
}

export interface ArmNodes {
  bar: number;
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
    const arm = { bar: text.indexOf("|", separator.from), from: separator.to, to: separator.to, nodes: [] };
    arms.push(arm);
    return arm;
  };
  const lead = headSeparator(candidate);
  let arm = lead ? open(lead) : undefined;
  for (let child = content?.firstChild ?? null; child; child = child.nextSibling) {
    if (cut !== undefined && child.from >= cut) break;
    if (child.name === ARM_SEPARATOR) {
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
  return alternatorHeadNodes(candidate)
    .flatMap((node) => (node.name === "LuauConditionalAlternatorCondition" ? containerValueNodes(node) : [node]))
    .filter((node) => !isTrivia(node));
}
