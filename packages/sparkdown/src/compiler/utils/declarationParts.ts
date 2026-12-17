import type { LinkedNode, NodeOf, SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { ancestorMatching } from "./ancestorMatching";
import { propertyKeyNode } from "./defineParts";
import { findChildByName } from "./findChildByName";
import { nodeNameSet } from "./nodeNameSet";
import { isValueListName, VARIABLE_DEFINITION_NAMES } from "./variableDefinitionNames";

const VARIABLE_DECL_SITE = nodeNameSet(["LuauVariableAssignment_begin", "LuauDefineBlockAssignment_begin"]);
const PROPERTY_DEFINITION = nodeNameSet(["LuauPropertyDefinition"]);
const PARAMETER_OWNER = nodeNameSet(["LuauFunctionDefinition", "LuauFunctionTypeDeclaration"]);

type NodeStep = <N extends SyntaxNodeLike>(node: N) => NodeOf<N> | null;

type ValueList<N> = { entries: N[][] } | { loose: N[] };

export function isWhitespaceOrComment(node: SyntaxNodeLike): boolean {
  return node.name.endsWith("Whitespace") || node.name.endsWith("Comment");
}

const valuesOf = (property: LinkedNode): LinkedNode[] => {
  const operation = getDescendent("LuauAssignmentOperation_content", property);
  const values: LinkedNode[] = [];
  for (let child = operation?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name !== "LuauAssignmentOperator" && !isWhitespaceOrComment(child)) values.push(child);
  }
  return values;
};

export const assignmentValues = valuesOf as <N extends SyntaxNodeLike>(property: N) => NodeOf<N>[];

export const propertyNameNode = ((property: LinkedNode): LinkedNode | null => {
  const content = findChildByName(property, "LuauPropertyDefinition_content");
  if (content && findChildByName(content, "LuauBracketKeyAssignment")) return null;
  const blockKey = propertyKeyNode(property);
  if (blockKey && blockKey.name !== "LuauVariableName" && blockKey.name !== "LuauDefineKeywordKey") return null;
  const ownBegin = findChildByName(property, "LuauPropertyDefinition_begin");
  const keywordKey = ownBegin ? getDescendent("LuauDefineKeywordKey", ownBegin) : undefined;
  if (keywordKey ?? blockKey) return keywordKey ?? blockKey;
  const begin = getDescendent(["LuauVariableAssignment_begin", "LuauSparkdownExplicitVariableAssignment_begin"], property);
  return getDescendent("LuauVariableName", begin ?? property) ?? null;
}) as NodeStep;

const listOf = (property: LinkedNode): ValueList<LinkedNode> => {
  const own = findChildByName(property, "LuauPropertyDefinition_content");
  const blockAssignment = own ? findChildByName(own, "LuauDefineBlockAssignment") : null;
  const block = blockAssignment ? getDescendent("LuauDefineBlock", blockAssignment) : undefined;
  let container = block ? findChildByName(block, "LuauDefineBlock_content") : null;
  if (!block) {
    const values = valuesOf(property);
    const table = values.length === 1 && values[0]!.name === "LuauTable" ? values[0]! : null;
    if (!table) return { loose: values };
    container = findChildByName(table, "LuauTable_content");
  }
  const entries: LinkedNode[][] = [];
  let entry: LinkedNode[] = [];
  for (let child = container?.firstChild ?? null; child; child = child.nextSibling) {
    if (child.name.endsWith("Separator") || (block && child.name === "Newline")) {
      entries.push(entry);
      entry = [];
    } else if (!isWhitespaceOrComment(child) && child.name !== "Newline") {
      entry.push(child);
    }
  }
  entries.push(entry);
  return { entries };
};

export const listValue = listOf as <N extends SyntaxNodeLike>(property: N) => ValueList<NodeOf<N>>;

export const parameterOwnerName = ((parameter: LinkedNode): LinkedNode | null => {
  const definition: LinkedNode | null = ancestorMatching(parameter, PARAMETER_OWNER as Set<string>);
  if (definition?.name === "LuauFunctionTypeDeclaration") {
    return getDescendent("LuauTypeFunctionName", definition) ?? null;
  }
  if (definition?.name === "LuauFunctionDefinition") {
    const declared = getDescendent("LuauFunctionDeclarationName", definition);
    return (declared && getDescendent("LuauFunctionName", declared)) ?? null;
  }
  return null;
}) as NodeStep;

export const isPropertyAssignmentName = (name: SyntaxNodeLike): boolean =>
  !!ancestorMatching(name, VARIABLE_DECL_SITE as Set<string>, 6) && !!ancestorMatching(name, PROPERTY_DEFINITION as Set<string>);

export const declaredVariableDefinition = ((name: LinkedNode): LinkedNode | null => {
  if (!ancestorMatching(name, VARIABLE_DECL_SITE as Set<string>, 6) || ancestorMatching(name, PROPERTY_DEFINITION as Set<string>)) {
    return null;
  }
  const definition: LinkedNode | null = ancestorMatching(name, VARIABLE_DEFINITION_NAMES as Set<string>);
  return definition && !isValueListName(name) ? definition : null;
}) as NodeStep;
