import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { ancestorMatching, findChildByName, firstDescendant } from "../../../syntax/cstTraversal";
import {
  declaredVariableDefinition,
  isPropertyAssignmentName,
  isWhitespaceOrComment as isTrivia,
  parameterOwnerName,
} from "../../../syntax/declarations";
import { isDefineMemberContent } from "../../../syntax/defineSyntax";
import { isExplicitRuleName, isLuauName, nodeNameSet } from "../../../syntax/ruleNames";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import type { Reference } from "../ReferenceAnnotator";
import { DEFINE_ASSET_TYPES, DEFINE_MEMBER_KINDS } from "./defineReferences";

type ReadText = (from: number, to: number) => string;
type RefRange = Range<SparkdownAnnotation<Reference>>;

const PROPERTY_NAME = nodeNameSet(["LuauPropertyName"]);
const VARIABLE = nodeNameSet(["LuauVariable"]);
const STRING_INDEX = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);
const LIST_SEPARATOR = nodeNameSet(["LuauCommaSeparator", "LuauSemicolonSeparator", "Newline"]);
const FUNCTION_DECL_NAME = nodeNameSet(["LuauFunctionDeclarationName"]);

function significantBefore(node: SyntaxNode): SyntaxNode | null {
  let sibling = node.prevSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.prevSibling;
  return sibling;
}

function significantAfter(node: SyntaxNode): SyntaxNode | null {
  let sibling = node.nextSibling;
  while (sibling && isTrivia(sibling)) sibling = sibling.nextSibling;
  return sibling;
}

function lineContinuationAfter(node: SyntaxNode): SyntaxNode | null {
  for (let current: SyntaxNode | null = node; current?.parent; current = current.parent) {
    let next = current.nextSibling;
    while (next && (isTrivia(next) || next.name === "Newline" || next.name.endsWith("_end"))) {
      next = next.nextSibling;
    }
    if (next) return isExplicitRuleName(next.name, "LuauLineContinuation") ? next : null;
  }
  return null;
}

function assignmentOfValue(value: SyntaxNode): SyntaxNode | null {
  if (value.parent?.name !== "LuauAssignmentOperation_content") return null;
  if (significantBefore(value)?.name !== "LuauAssignmentOperator" || significantAfter(value)) return null;
  return value.parent.parent;
}

function isNextLineValue(value: SyntaxNode): boolean {
  const before = significantBefore(value);
  const lineBreak = before && getDescendent("LuauAssignmentLineBreak", before);
  return !!lineBreak && lineBreak.to === before.to;
}

function endsEntry(value: SyntaxNode): boolean {
  const after = significantAfter(value);
  return !after || LIST_SEPARATOR.has(after.name);
}

function isPropertyValueNode(path: SyntaxNode): boolean {
  let value: SyntaxNode = path;
  while (value.parent?.name === "LuauParenthetical_content") {
    if (significantBefore(value) || significantAfter(value)) {
      return false;
    }
    value = value.parent.parent!;
  }
  if (isDefineMemberContent(value.parent) || value.parent?.name === "LuauDefineBlock_content") {
    return isNextLineValue(value) && endsEntry(value);
  }
  const holder = assignmentOfValue(value)?.parent;
  const property = holder?.name === "LuauVariableAssignment_content" ? holder.parent?.parent : holder;
  return property?.name === "LuauPropertyDefinition_content";
}

function isListEntry(value: SyntaxNode): boolean {
  const before = significantBefore(value);
  return endsEntry(value) && (!before || LIST_SEPARATOR.has(before.name) || isNextLineValue(value));
}

function isDefineValueNode(path: SyntaxNode): boolean {
  let value: SyntaxNode = path;
  for (;;) {
    if (isPropertyValueNode(value)) return true;
    const content = value.parent;
    if (content?.name === "LuauDefineBlock_content") return isListEntry(value);
    if (content?.name === "LuauParenthetical_content") {
      if (significantBefore(value) || significantAfter(value)) return false;
      value = content.parent!;
    } else if (content?.name === "LuauTable_content") {
      if (!isListEntry(value)) return false;
      value = content.parent!;
    } else {
      const table = assignmentOfValue(value)?.parent;
      if (table?.name !== "LuauTable_content") return false;
      value = table.parent!;
    }
  }
}

function accessPartsOf(path: SyntaxNode): SyntaxNode[] | null {
  const content = findChildByName(path, "LuauAccessPath_content");
  const parts: SyntaxNode[] = [];
  for (let part = content?.firstChild; part; part = part.nextSibling) {
    if (part.name !== "LuauAccessPart") return null;
    parts.push(part);
  }
  return parts.length >= 1 && parts.length <= 2 ? parts : null;
}

function definePropertyReference(
  path: SyntaxNode | null | undefined,
): { variable: SyntaxNode; property: SyntaxNode | null } | null {
  return path?.name === "LuauAccessPath" && isPropertyValueNode(path) ? variableAndProperty(path) : null;
}

function variableAndProperty(path: SyntaxNode): { variable: SyntaxNode; property: SyntaxNode | null } | null {
  const parts = accessPartsOf(path);
  if (!parts) return null;
  const variable = parts[0]!.firstChild;
  const variableName = variable?.name === "LuauVariable" ? getDescendent("LuauVariableName", variable) : null;
  if (!variableName) return null;
  if (parts.length === 1) return { variable: variableName, property: null };
  const accessor = parts[1]!.firstChild;
  const propertyName = accessor?.name === "LuauPropertyAccessor" ? getDescendent("LuauPropertyName", accessor) : null;
  return propertyName ? { variable: variableName, property: propertyName } : null;
}

function segmentName(accessor: SyntaxNode, read: ReadText): SyntaxNode | null {
  if (accessor.name === "LuauPropertyAccessor") {
    return firstDescendant(accessor, PROPERTY_NAME);
  }
  if (accessor.name === "LuauPropertyIndexer") {
    const content = findChildByName(accessor, "LuauPropertyIndexer_content");
    const index: SyntaxNode[] = [];
    for (let child = content?.firstChild; child; child = child.nextSibling) {
      if (!isTrivia(child)) index.push(child);
    }
    const string = index.length === 1 && STRING_INDEX.has(index[0]!.name) ? index[0]! : null;
    const name = string && findChildByName(string, `${string.name}_content`);
    if (name && isLuauName(read(name.from, name.to))) return name;
  }
  return null;
}

function pushSegments(
  annotations: RefRange[],
  root: SyntaxNode,
  path: string[],
  first: SyntaxNode | null,
  read: ReadText,
): boolean {
  for (let part = first; part; part = part.nextSibling) {
    if (isTrivia(part)) continue;
    const accessor = isExplicitRuleName(part.name, "LuauAccessPart") ? part.firstChild : part;
    const segment = accessor && segmentName(accessor, read);
    if (!segment) return false;
    path.push(read(segment.from, segment.to));
    annotations.push(
      SparkdownAnnotation.mark<Reference>({
        symbolIds: [path.join(".")],
        kind: "read",
        root: segment.from - root.from,
      }).range(segment.from, segment.to),
    );
  }
  return true;
}

function accessRootContext(root: SyntaxNode): { part: SyntaxNode; path: SyntaxNode } | null {
  const part = ancestorMatching(root, VARIABLE, 2)?.parent;
  const path = part?.parent?.parent;
  if (
    !part ||
    !path ||
    !isExplicitRuleName(part.name, "LuauAccessPart") ||
    !isExplicitRuleName(path.name, "LuauAccessPath") ||
    significantBefore(part)
  ) {
    return null;
  }
  return { part, path };
}

function pushAccessPathSegments(annotations: RefRange[], root: SyntaxNode, name: string, read: ReadText): void {
  const ctx = accessRootContext(root);
  if (!ctx) return;
  if (definePropertyReference(ctx.path)?.property && DEFINE_ASSET_TYPES.includes(name)) return;
  const segments = [name];
  if (!pushSegments(annotations, root, segments, ctx.part.nextSibling, read)) return;
  let first = ctx.path;
  let last = ctx.path;
  for (;;) {
    const next = significantAfter(last);
    if (next && isExplicitRuleName(next.name, "LuauChainedPropertyAccess")) {
      const content = findChildByName(next, `${next.name}_content`);
      if (!pushSegments(annotations, root, segments, content?.firstChild ?? null, read)) return;
      last = next;
      continue;
    }
    if (next && next.name !== "Newline") return;
    if (!next && first.parent?.name === "LuauParenthetical_content" && !significantBefore(first)) {
      first = last = first.parent.parent!;
      continue;
    }
    const continuation = lineContinuationAfter(last);
    const content = continuation && findChildByName(continuation, `${continuation.name}_content`);
    if (!content || !pushSegments(annotations, root, segments, content.firstChild, read)) return;
    first = last = continuation;
  }
}

export function collectLuauHeaderReference(
  nodeRef: SparkdownSyntaxNodeRef,
  divertPathParts: string[],
  read: ReadText,
): RefRange | null | undefined {
  if (nodeRef.name === "LuauFunctionName") {
    const isDeclaration = !!ancestorMatching(nodeRef.node, FUNCTION_DECL_NAME);
    return SparkdownAnnotation.mark<Reference>({
      ...(isDeclaration ? { declaration: "function" } : {}),
      symbolIds: [read(nodeRef.from, nodeRef.to)],
      kind: isDeclaration ? "write" : "read",
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "SceneDeclarationName") {
    return SparkdownAnnotation.mark<Reference>({
      declaration: "scene",
      symbolIds: [read(nodeRef.from, nodeRef.to)],
      kind: "write",
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "BranchDeclarationName" || nodeRef.name === "LabelDeclarationName") {
    return SparkdownAnnotation.mark<Reference>({
      declaration: nodeRef.name === "BranchDeclarationName" ? "branch" : "label",
      symbolIds: ["." + read(nodeRef.from, nodeRef.to)],
      kind: "write",
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "LuauFunctionParameter") {
    const functionNameNode = parameterOwnerName(nodeRef.node);
    const fnName = functionNameNode ? read(functionNameNode.from, functionNameNode.to).trim() : "";
    const paramName = read(nodeRef.from, nodeRef.to).trim();
    return SparkdownAnnotation.mark<Reference>({
      declaration: "param",
      symbolIds: [fnName ? `${fnName}.${paramName}` : paramName],
      kind: "write",
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "DivertPart") {
    divertPathParts.push(read(nodeRef.from, nodeRef.to));
    return null;
  }
  if (nodeRef.name === "DivertPartName") {
    const divertPath = divertPathParts.join("");
    return SparkdownAnnotation.mark<Reference>({
      usage: "divert",
      symbolIds: ["." + divertPath, divertPath],
      firstMatchOnly: true,
      kind: "read",
    }).range(nodeRef.from, nodeRef.to);
  }
  return undefined;
}

function collectVariableNameReferences(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] {
  const name = read(nodeRef.from, nodeRef.to);
  if (isPropertyAssignmentName(nodeRef.node)) return [];
  const definition = declaredVariableDefinition(nodeRef.node);
  if (definition) {
    const scopeNode = getDescendent("LuauScopeModifier", definition);
    const scope = scopeNode ? read(scopeNode.from, scopeNode.to).trim() : "";
    return [
      SparkdownAnnotation.mark<Reference>({
        declaration: scope === "const" ? "const" : "var",
        symbolIds: [name],
        kind: "write",
      }).range(nodeRef.from, nodeRef.to),
    ];
  }
  const valueReference = definePropertyReference(nodeRef.node.parent?.parent?.parent?.parent?.parent);
  const asset = valueReference && !valueReference.property ? { types: DEFINE_ASSET_TYPES, name } : undefined;
  const references: RefRange[] = [
    SparkdownAnnotation.mark<Reference>({
      symbolIds: ["." + name, name],
      kind: "read",
      linkable: true,
      firstMatchOnly: true,
      ...(asset ? { asset } : {}),
    }).range(nodeRef.from, nodeRef.to),
  ];
  pushAccessPathSegments(references, nodeRef.node, name, read);
  return references;
}

function collectNewExpressionReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] {
  const name = read(nodeRef.from, nodeRef.to).trim();
  const prefix = nodeRef.name === "LuauNewClassName" ? nodeRef.node.prevSibling : null;
  const kindNode = prefix?.name === "LuauNewKindPrefix" ? getDescendent("LuauNewKindName", prefix) : null;
  const kind = kindNode ? read(kindNode.from, kindNode.to).trim() : "";
  return [
    SparkdownAnnotation.mark<Reference>({
      symbolIds: kind ? [`${kind}.${name}`] : ["." + name, name],
      kind: "read",
      linkable: true,
      ...(kind ? {} : { firstMatchOnly: true }),
    }).range(nodeRef.from, nodeRef.to),
  ];
}

function collectPropertyAssetReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  const valueReference = definePropertyReference(nodeRef.node.parent?.parent?.parent?.parent?.parent);
  if (!valueReference?.property) return undefined;
  const type = read(valueReference.variable.from, valueReference.variable.to);
  if (!DEFINE_ASSET_TYPES.includes(type)) return undefined;
  const name = read(nodeRef.from, nodeRef.to);
  return [
    SparkdownAnnotation.mark<Reference>({
      symbolIds: [`${type}.${name}`],
      kind: "read",
      asset: { types: [type], name, typed: true },
    }).range(nodeRef.from, nodeRef.to),
  ];
}

function collectDefineMemberReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  const path = nodeRef.node.parent?.parent?.parent?.parent?.parent;
  if (path?.name !== "LuauAccessPath") return undefined;
  const parts = variableAndProperty(path);
  if (!parts?.property) return undefined;
  const kind = read(parts.variable.from, parts.variable.to);
  if (!DEFINE_MEMBER_KINDS.includes(kind) || !isDefineValueNode(path)) return undefined;
  return [
    SparkdownAnnotation.mark<Reference>({
      member: { kind, name: read(nodeRef.from, nodeRef.to) },
    }).range(nodeRef.from, nodeRef.to),
  ];
}

export function collectLuauExpressionReferences(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  if (nodeRef.name === "LuauVariableName") return collectVariableNameReferences(nodeRef, read);
  if (nodeRef.name === "LuauNewKindName" || nodeRef.name === "LuauNewClassName") {
    return collectNewExpressionReference(nodeRef, read);
  }
  if (nodeRef.name === "LuauPropertyName") {
    return collectPropertyAssetReference(nodeRef, read) ?? collectDefineMemberReference(nodeRef, read);
  }
  return undefined;
}
