import { isExplicitRuleName } from "./explicitRuleNames";
import { type SyntaxNode } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { nodeNameSet } from "./nodeNameSet";
import { ancestorMatching } from "./ancestorMatching";
import { soleVariableName } from "../lint/luauTree";
import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { findChildByName } from "./findChildByName";

export const VARIABLE_DEFINITION_NAMES = nodeNameSet([
  "LuauVariableDefinition",
  "LuauSparkdownVariableDefinition",
]);

export const VARIABLE_DEFINITION_CONTENT_NAMES = nodeNameSet([
  "LuauVariableDefinition_content",
  "LuauSparkdownVariableDefinition_content",
]);

export const VARIABLE_DEFINITION_BEGIN_NAMES = nodeNameSet([
  "LuauVariableDefinition_begin",
  "LuauSparkdownVariableDefinition_begin",
]);

export const VARIABLE_DEFINITION_END_NAMES = nodeNameSet([
  "LuauVariableDefinition_end",
  "LuauSparkdownVariableDefinition_end",
]);

type NodeStep = <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

export const ownAssignmentOperation = ((assignment: LinkedNode): LinkedNode | null => {
  const content = findChildByName(assignment, `${assignment.name}_content`);
  if (!content) return null;
  return (
    findChildByName(content, "LuauAssignmentOperation") ??
    findChildByName(content, "LuauSparkdownExplicitAssignmentOperation") ??
    findChildByName(content, "LuauSparkdownAssignmentOperation")
  );
}) as NodeStep;

export function nameOnlyAssignmentName(node: SyntaxNode): SyntaxNode | null {
  if (!isExplicitRuleName(node.name, "LuauVariableAssignment")) return null;
  const content = node.getChild(`${node.name}_content`);
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (!child.name.includes("Comment") && !child.name.endsWith("Whitespace")) {
      return null;
    }
  }
  return assignmentListName(node);
}

export const assignmentListName = ((node: LinkedNode): LinkedNode | null => {
  if (!isExplicitRuleName(node.name, "LuauVariableAssignment")) return null;
  const begin = findChildByName(node, `${node.name}_begin`);
  return begin ? (getDescendent("LuauVariableName", begin) ?? null) : null;
}) as NodeStep;

export const valueListAssignmentName = ((node: LinkedNode): LinkedNode | null => {
  if (!node.parent || !VARIABLE_DEFINITION_CONTENT_NAMES.has(node.parent.name)) {
    return null;
  }
  const name = assignmentListName(node);
  if (!name) return null;
  for (let prev = node.prevSibling; prev; prev = prev.prevSibling) {
    if (isExplicitRuleName(prev.name, "LuauVariableAssignment") && ownAssignmentOperation(prev)) {
      return name;
    }
  }
  return null;
}) as NodeStep;

export function isValueListName(nameNode: SyntaxNodeLike): boolean {
  for (let cur = nameNode.parent, depth = 0; cur && depth < 6; cur = cur.parent, depth++) {
    if (isExplicitRuleName(cur.name, "LuauVariableAssignment")) {
      return valueListAssignmentName(cur)?.from === nameNode.from;
    }
  }
  return false;
}

const ACCESS_PATH = nodeNameSet(["LuauAccessPath"]);
const BEFORE_BARE_TARGET = nodeNameSet([
  "LuauVariableAssignment",
  "LuauAccessPath",
  "LuauCommaSeparator",
  "LuauCommaLineBreak",
  "OptionalWhitespace",
  "ExtraWhitespace",
  "RequiredWhitespace",
]);

export function isBareDeclarationTarget(node: SyntaxNode | undefined): boolean {
  const path = ancestorMatching(node, ACCESS_PATH, 6);
  if (!path?.parent || !VARIABLE_DEFINITION_CONTENT_NAMES.has(path.parent.name)) {
    return false;
  }
  if (soleVariableName(path)?.from !== node?.from) return false;
  for (let prev = path.prevSibling; prev; prev = prev.prevSibling) {
    if (!BEFORE_BARE_TARGET.has(prev.name)) return false;
    if (isExplicitRuleName(prev.name, "LuauVariableAssignment") && ownAssignmentOperation(prev)) {
      return false;
    }
  }
  return true;
}
