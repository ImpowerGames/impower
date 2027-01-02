import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { ancestorMatching, findChildByName, firstDescendant, nodeAfter, nodeBefore, nodePast } from "../../../syntax/cstTraversal";
import {
  declaredVariableDefinition,
  isPropertyAssignmentName,
  isWhitespaceOrComment as isTrivia,
  parameterOwnerName,
} from "../../../syntax/declarations";
import { DEFINE_ASSET_TYPES, endsItsLine, hasTypedValueCheck, isDefineMemberContent } from "../../../syntax/defineSyntax";
import { isExplicitRuleName, isLuauName, nodeNameSet } from "../../../syntax/ruleNames";
import { pictureReferenceAround, pictureReferenceParts } from "../../../syntax/luauTreeHelpers";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import { namesPicture } from "../../stylePictureProp";
import type { Reference } from "../ReferenceAnnotator";

type ReadText = (from: number, to: number) => string;
type RefRange = Range<SparkdownAnnotation<Reference>>;

const PROPERTY_NAME = nodeNameSet(["LuauPropertyName"]);
const VARIABLE = nodeNameSet(["LuauVariable"]);
const STRING_INDEX = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);
const LIST_SEPARATOR = nodeNameSet(["LuauCommaSeparator", "LuauSemicolonSeparator", "Newline"]);
const KEYED_ASSIGNMENT_CONTENT = nodeNameSet(["LuauVariableAssignment_content", "LuauBracketKeyAssignment_content"]);
const FUNCTION_DECL_NAME = nodeNameSet(["LuauFunctionDeclarationName"]);
const FUNCTION_CALL = nodeNameSet(["LuauFunctionCall"]);
const DIVERT_PATH = nodeNameSet(["DivertPath"]);
const DIVERT_PART_NAME = nodeNameSet(["DivertPartName"]);

function significantBefore(node: SyntaxNode): SyntaxNode | null {
  let sibling = nodeBefore(node);
  while (sibling && isTrivia(sibling)) sibling = nodeBefore(sibling);
  return sibling;
}

function significantAfter(node: SyntaxNode): SyntaxNode | null {
  let sibling = nodeAfter(node);
  while (sibling && isTrivia(sibling)) sibling = nodeAfter(sibling);
  return sibling;
}

function lineContinuationAfter(node: SyntaxNode): SyntaxNode | null {
  let next = nodePast(node);
  while (next && (isTrivia(next) || next.name === "Newline" || next.name.endsWith("_end"))) next = nodePast(next);
  return next && isExplicitRuleName(next.name, "LuauLineContinuation") ? next : null;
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
  const property = holder && KEYED_ASSIGNMENT_CONTENT.has(holder.name) ? holder.parent?.parent : holder;
  return property?.name === "LuauPropertyDefinition_content";
}

function isListEntry(value: SyntaxNode): boolean {
  const before = significantBefore(value);
  return endsEntry(value) && (!before || LIST_SEPARATOR.has(before.name) || endsItsLine(before) || isNextLineValue(value));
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

function defineValueKind(path: SyntaxNode | null | undefined, read: ReadText): string | null {
  const parts = path?.name === "LuauAccessPath" ? accessPartsOf(path) : null;
  const variable = parts?.length === 2 ? parts[0]!.firstChild : null;
  if (variable?.name !== "LuauVariable" || parts![1]!.firstChild?.name !== "LuauPropertyAccessor") return null;
  const kind = read(variable.from, variable.to).trim();
  return hasTypedValueCheck(kind) && isDefineValueNode(path!) ? kind : null;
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
  if (DEFINE_ASSET_TYPES.includes(name) && defineValueKind(ctx.path, read)) return;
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

const isDivertTargetName = (functionName: SyntaxNode): boolean =>
  ancestorMatching(functionName, FUNCTION_CALL)?.parent?.name === "DivertTarget_content";

const divertReference = (path: string, root = 0): SparkdownAnnotation<Reference> =>
  SparkdownAnnotation.mark<Reference>({
    usage: "divert",
    symbolIds: ["." + path, path],
    firstMatchOnly: true,
    kind: "read",
    ...(root ? { root } : {}),
  });

const firstDivertName = (name: SyntaxNode): SyntaxNode =>
  firstDescendant(ancestorMatching(name, DIVERT_PATH), DIVERT_PART_NAME)!;

export function collectLuauHeaderReference(
  nodeRef: SparkdownSyntaxNodeRef,
  divertPathParts: string[],
  read: ReadText,
): RefRange | null | undefined {
  if (nodeRef.name === "LuauFunctionName") {
    const isDeclaration = !!ancestorMatching(nodeRef.node, FUNCTION_DECL_NAME);
    if (!isDeclaration && isDivertTargetName(nodeRef.node)) {
      return divertReference(read(nodeRef.from, nodeRef.to)).range(nodeRef.from, nodeRef.to);
    }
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
    const root = nodeRef.from - firstDivertName(nodeRef.node).from;
    return divertReference(divertPathParts.join(""), root).range(nodeRef.from, nodeRef.to);
  }
  return undefined;
}

function collectVariableNameReferences(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] {
  const name = read(nodeRef.from, nodeRef.to);
  if (isPropertyAssignmentName(nodeRef.node)) return [];
  const picture = pictureReferenceAround(nodeRef.node);
  if (picture && !namesPicture(picture, read)) return [];
  if (pictureReferenceParts(picture)?.options.length) {
    return [SparkdownAnnotation.mark<Reference>({ symbolIds: ["." + name], kind: "read", linkable: true }).range(nodeRef.from, nodeRef.to)];
  }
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
  const references: RefRange[] = [
    SparkdownAnnotation.mark<Reference>({
      symbolIds: ["." + name, name],
      kind: "read",
      linkable: true,
      firstMatchOnly: true,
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

const PICTURE_TYPES = ["filteredimage", "layeredimage", "image"];

function collectPictureReferences(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  const picture = pictureReferenceParts(pictureReferenceAround(nodeRef.node));
  if (!picture) return undefined;
  if (!namesPicture(nodeRef.node, read)) return [];
  const { from } = picture.name;
  const to = picture.optionsEnd;
  const look = read(from, to);
  const name = read(from, picture.name.to);
  const lookReference = SparkdownAnnotation.mark<Reference>({
    selectors: [{ types: PICTURE_TYPES, name: look, displayType: "image" }],
    symbolIds: PICTURE_TYPES.map((type) => `${type}.${look}`),
    kind: "read",
    linkable: true,
  });
  return [
    ...(picture.options.length > 0 ? [lookReference.range(from, to)] : []),
    SparkdownAnnotation.mark<Reference>({
      symbolIds: [`image.${name}`],
      kind: "read",
      asset: { types: ["image"], name },
    }).range(from, picture.name.to),
  ];
}

function collectDefineValueReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  const kind = defineValueKind(nodeRef.node.parent?.parent?.parent?.parent?.parent, read);
  if (!kind) return undefined;
  const name = read(nodeRef.from, nodeRef.to);
  const reference: Reference = DEFINE_ASSET_TYPES.includes(kind)
    ? { symbolIds: [`${kind}.${name}`], kind: "read", asset: { types: [kind], name } }
    : { member: { kind, name } };
  return [SparkdownAnnotation.mark<Reference>(reference).range(nodeRef.from, nodeRef.to)];
}

export function collectLuauExpressionReferences(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange[] | undefined {
  if (nodeRef.name === "LuauVariableName") return collectVariableNameReferences(nodeRef, read);
  if (nodeRef.name === "LuauNewKindName" || nodeRef.name === "LuauNewClassName") {
    return collectNewExpressionReference(nodeRef, read);
  }
  if (nodeRef.name === "LuauPropertyName") return collectPictureReferences(nodeRef, read) ?? collectDefineValueReference(nodeRef, read);
  return undefined;
}
