import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { fieldsInBlocks } from "../../../lower/define/configDefineEval";
import { readConfigDefine } from "../../../lower/define/configDefineReading";
import { storyTextRun } from "../../../lower/expression/lowerStoryText";
import { findChildByName, firstDescendant } from "../../../syntax/cstTraversal";
import { assignmentValues, listValue, propertyNameNode } from "../../../syntax/declarations";
import {
  configDefineKind,
  defineHeader,
  defineKindNode,
  defineWrittenKindNode,
  isDefineMemberContent,
  OWN_KEYWORD_KINDS,
  parenKeyText,
  propertyKeyNode,
  propertyValueCandidates,
} from "../../../syntax/defineSyntax";
import { amendKeywordNode } from "../../../syntax/amendSyntax";
import { CHARACTER_ALIAS_ID } from "../../../syntax/dialogue";
import { processLuauEscapes } from "../../../syntax/literals";
import { nodeNameSet } from "../../../syntax/ruleNames";
import type { SparkdownNodeName, SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import type { SparkDeclaration, SparkSelector } from "../../../types/programTypes";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import type { Reference } from "../ReferenceAnnotator";

type ReadText = (from: number, to: number) => string;
type RefRange = Range<SparkdownAnnotation<Reference>>;

export const STRUCTURAL_TYPE_BY_NODE: Partial<Record<SparkdownNodeName, string>> = {
  LuauLayout: "layout",
  LuauComponent: "component",
};

const STRING_INDEX = nodeNameSet(["LuauDoubleQuotedString", "LuauSingleQuotedString"]);

const PAREN_KEY_TOKENS = nodeNameSet([
  "BuiltinComponentName",
  "CustomComponentName",
  "SelectorPropertyNamePart",
  "LuauKeyframeSelector",
  "LuauSparkleClassName",
  "SelectorStateName",
]);

const RULE_NAMES = nodeNameSet(["CustomComponentName", "LuauSparkleClassName"]);

interface DefineHeaderState {
  defineType: string;
  defineName: string;
  inStructural: boolean;
  amends: boolean;
  oopKind: string;
  oopKindWritten: boolean;
}

export interface DefineTraversalState extends DefineHeaderState {
  enclosing: DefineHeaderState[];
  defineBlockPaths: Map<number, string[] | null>;
}

const NO_DEFINE: Readonly<DefineHeaderState> = {
  defineType: "",
  defineName: "",
  inStructural: false,
  amends: false,
  oopKind: "",
  oopKindWritten: false,
};

export function createDefineTraversalState(): DefineTraversalState {
  return { ...NO_DEFINE, enclosing: [], defineBlockPaths: new Map() };
}

function enterDefineBlock(state: DefineTraversalState): void {
  const { defineType, defineName, inStructural, amends, oopKind, oopKindWritten } = state;
  state.enclosing.push({ defineType, defineName, inStructural, amends, oopKind, oopKindWritten });
  Object.assign(state, NO_DEFINE);
}

export function leaveDefineBlock(state: DefineTraversalState): void {
  Object.assign(state, state.enclosing.pop() ?? NO_DEFINE);
}

const textOf = (node: SyntaxNode | null | undefined, read: ReadText): string =>
  node ? read(node.from, node.to).trim() : "";

const typeNameSelector = (type: string): { selectors?: SparkSelector[] } =>
  OWN_KEYWORD_KINDS.has(type)
    ? {}
    : { selectors: [{ types: [type], name: "$default", displayType: "type", displayName: type }] };

export function enterDefineBlockHeader(
  nodeRef: SparkdownSyntaxNodeRef,
  state: DefineTraversalState,
  read: ReadText,
): boolean {
  if (nodeRef.name === "LuauDefine") {
    enterDefineBlock(state);
    state.amends = !!amendKeywordNode(nodeRef.node);
    const configKind = configDefineKind(nodeRef.node, (from, to) => read(from, to) ?? "");
    if (configKind) {
      state.inStructural = true;
      state.defineType = configKind;
      const configHeader = defineHeader(nodeRef.node);
      state.defineName = configHeader ? textOf(getDescendent("LuauDefineName", configHeader), read) : "";
      return true;
    }
    state.inStructural = false;
    const kind = defineKindNode(nodeRef.node);
    state.oopKind = kind ? read(kind.from, kind.to).trim() : "";
    state.oopKindWritten = !!defineWrittenKindNode(nodeRef.node);
    const header = defineHeader(nodeRef.node);
    const name = header ? textOf(getDescendent("LuauDefineName", header), read) : "";
    if (state.oopKind) {
      state.defineType = state.oopKind;
      state.defineName = name;
    } else if (name) {
      state.defineType = name;
      state.defineName = "$default";
    }
    return true;
  }
  const structuralType = STRUCTURAL_TYPE_BY_NODE[nodeRef.name];
  if (structuralType) {
    enterDefineBlock(state);
    state.inStructural = true;
    state.amends = !!amendKeywordNode(nodeRef.node);
    state.defineType = structuralType;
    state.defineName = textOf(getDescendent("LuauDefineName", nodeRef.node), read);
    return true;
  }
  return false;
}

function amendedTargetReference(
  { name, from, to }: SparkdownSyntaxNodeRef,
  state: DefineTraversalState,
  read: ReadText,
): RefRange | null | undefined {
  if (name === "LuauDefineParentName") {
    if (!state.inStructural && !state.oopKindWritten) return null;
    return SparkdownAnnotation.mark<Reference>({
      symbolIds: [`${state.defineType}.${read(from, to).trim()}`],
      kind: "read",
      linkable: true,
    }).range(from, to);
  }
  if (name === "LuauDefineKindName") {
    return SparkdownAnnotation.mark<Reference>({ symbolIds: [read(from, to).trim()], kind: "read" }).range(from, to);
  }
  if (name !== "LuauDefineName") return undefined;
  const target = read(from, to).trim();
  const ofKind = !state.inStructural && !state.oopKind;
  return SparkdownAnnotation.mark<Reference>({
    symbolIds: [ofKind ? target : `${state.defineType}.${target}`],
    kind: "read",
    linkable: true,
    amends: true,
  }).range(from, to);
}

export function collectDefineHeaderNameReference(
  nodeRef: SparkdownSyntaxNodeRef,
  state: DefineTraversalState,
  read: ReadText,
): RefRange | null | undefined {
  if (state.amends) return amendedTargetReference(nodeRef, state, read);
  if (nodeRef.name === "LuauDefineName") {
    const name = read(nodeRef.from, nodeRef.to).trim();
    if (state.inStructural) {
      state.defineName = name;
      return SparkdownAnnotation.mark<Reference>({
        declaration: "define_variable_name",
        symbolIds: [`${state.defineType}.${name}`],
        ...(state.defineType === "style" ? { interdependentIds: [`layer.${name}`] } : {}),
        kind: "write",
        linkable: true,
      }).range(nodeRef.from, nodeRef.to);
    }
    if (state.oopKind) {
      state.defineName = name;
      return SparkdownAnnotation.mark<Reference>({
        declaration: "define_variable_name",
        symbolIds: [`${state.oopKind}.${name}`],
        kind: "write",
        linkable: true,
      }).range(nodeRef.from, nodeRef.to);
    }
    state.defineType = name;
    state.defineName = "$default";
    return SparkdownAnnotation.mark<Reference>({
      declaration: "define_type_name",
      symbolIds: [name],
      kind: "write",
      ...typeNameSelector(name),
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "LuauDefineKindName") {
    if (state.inStructural) return null;
    const kind = read(nodeRef.from, nodeRef.to).trim();
    state.defineType = kind;
    return SparkdownAnnotation.mark<Reference>({
      declaration: "define_type_name",
      symbolIds: [kind],
      kind: "write",
      ...typeNameSelector(kind),
    }).range(nodeRef.from, nodeRef.to);
  }
  if (nodeRef.name === "LuauDefineParentName") {
    const parent = read(nodeRef.from, nodeRef.to).trim();
    return (
      state.inStructural || state.oopKindWritten
        ? SparkdownAnnotation.mark<Reference>({
            symbolIds: [`${state.defineType}.${parent}`],
            kind: "read",
            linkable: true,
          })
        : SparkdownAnnotation.mark<Reference>({
            declaration: "define_type_name",
            symbolIds: [parent],
            kind: "write",
            ...typeNameSelector(parent),
          })
    ).range(nodeRef.from, nodeRef.to);
  }
  return undefined;
}

const parenKeyTextNode = (property: SyntaxNode): SyntaxNode | null => {
  const key = propertyNameNode(property) ? null : propertyKeyNode(property);
  return key?.name === "LuauDefineParenKey" ? (getDescendent("LuauDefineParenKeyText", key) ?? null) : null;
};

function ruleNameReferences(property: SyntaxNode, keyed: SyntaxNode, read: ReadText): RefRange[] {
  const references: RefRange[] = [];
  parenKeyTextNode(property)?.cursor().iterate(({ name, from, to }) => {
    if (RULE_NAMES.has(name) && from !== keyed.from) {
      const written = read(from, to);
      references.push(
        SparkdownAnnotation.mark<Reference>({
          symbolIds: [`style.${written}`],
          interdependentIds: [`layer.${written}`],
          kind: "read",
        }).range(from, to),
      );
    }
  });
  return references;
}

function defineKeyToken(property: SyntaxNode, read: ReadText): { node: SyntaxNode; text: string; paren: boolean } | null {
  const name = propertyNameNode(property);
  const keyText = parenKeyTextNode(property);
  const node: SyntaxNode | null = name ?? (keyText ? firstDescendant(keyText, PAREN_KEY_TOKENS) : null);
  const text = node ? read(node.from, node.to).trim() : "";
  return node && text ? { node, text, paren: !name } : null;
}

function defineKeySegment(property: SyntaxNode, read: ReadText): string | null {
  const key = defineKeyToken(property, read);
  if (key) return key.text;
  const keyNode = propertyKeyNode(property);
  if (!keyNode) return null;
  if (keyNode.name === "LuauDefineParenKey") return parenKeyText(keyNode, read) || null;
  const quoted = getDescendent(["LuauDoubleQuotedString_content", "LuauSingleQuotedString_content"], keyNode);
  return textOf(quoted ?? keyNode, read) || null;
}

function defineBlockPath(content: SyntaxNode, state: DefineTraversalState, read: ReadText): string[] | null {
  const block = content.parent;
  const holder = block?.parent;
  if (!block || !holder) return null;
  if (holder.name === "LuauDefineBlockAssignment_content") {
    const property = holder.parent?.parent?.parent;
    const segment = property && defineKeySegment(property, read);
    const prefix = segment ? containerPath(property.parent, state, read) : null;
    return prefix && segment ? [...prefix, segment] : null;
  }
  const prefix = containerPath(holder, state, read);
  if (!prefix) return null;
  let index = 0;
  for (let prev = block.prevSibling; prev; prev = prev.prevSibling) {
    if (prev.name === "LuauDefineBlock") index += 1;
  }
  return [...prefix, String(index)];
}

function containerPath(
  container: SyntaxNode | null | undefined,
  state: DefineTraversalState,
  read: ReadText,
): string[] | null {
  if (isDefineMemberContent(container)) return [];
  if (container?.name !== "LuauDefineBlock_content") return null;
  const cached = state.defineBlockPaths.get(container.from);
  if (cached !== undefined) return cached;
  const path = defineBlockPath(container, state, read);
  state.defineBlockPaths.set(container.from, path);
  return path;
}

function structKeyReference(
  state: DefineTraversalState,
  path: (string | number)[],
  key: string,
  { from, to, name }: SyntaxNode,
): RefRange {
  const classWords = key.split(" ").filter(Boolean);
  return SparkdownAnnotation.mark<Reference>({
    declaration: "property",
    symbolIds: [
      `${state.defineType}.${state.defineName}.${path.join(".")}`,
      ...(state.defineType === "layout" ? classWords.map((w) => `layer.${w}`) : []),
      ...(state.defineType === "style" && RULE_NAMES.has(name) ? [`style.${key}`] : []),
    ],
    interdependentIds:
      state.defineType === "style"
        ? classWords.map((w) => `layer.${w}`)
        : state.defineType === "layout"
          ? classWords.map((w) => `style.${w}`)
          : [],
    kind: "write",
  }).range(from, to);
}

const assignedProperty = (state: DefineTraversalState, property: string): SparkDeclaration => ({
  modifier: "define",
  type: state.defineType,
  name: state.defineName,
  property,
});

const writtenValueReference = (state: DefineTraversalState, property: string, from: number, to: number): RefRange =>
  SparkdownAnnotation.mark<Reference>({
    assigned: assignedProperty(state, property),
    prop: true,
    ...(state.amends ? { amends: true as const } : {}),
  }).range(from, to);

const namedValueReference = (state: DefineTraversalState, property: string, from: number, to: number): RefRange =>
  SparkdownAnnotation.mark<Reference>({ assigned: assignedProperty(state, property) }).range(from, to);

function isAccessPathAt(define: SyntaxNode, from: number, to: number, read: ReadText): boolean {
  let node: SyntaxNode | null = define.resolveInner(from, 1);
  while (node && node.from === from) {
    if (node.name === "LuauAccessPath") return node.to >= to && !read(to, node.to).trim();
    node = node.parent;
  }
  return false;
}

function assignedValueReferences(
  state: DefineTraversalState,
  property: string,
  values: SyntaxNode[],
): RefRange[] {
  if (state.defineType === "style") return [];
  const first = values[0];
  const last = values.at(-1);
  if (!first || !last) return [];
  const references = [writtenValueReference(state, property, first.from, last.to)];
  if (values.length === 1 && first.name === "LuauAccessPath") {
    references.push(namedValueReference(state, property, first.from, first.to));
  }
  return references;
}

export function collectStyleValueReferences(define: SyntaxNode, state: DefineTraversalState, read: ReadText): RefRange[] {
  if (state.defineType !== "style") return [];
  const fields = readConfigDefine(define, read)?.fields ?? [];
  return [...fields, ...fieldsInBlocks(fields)].flatMap((field) => {
    if (field.kind !== "field" || (field.value.kind === "table" && field.value.form === "block")) return [];
    const { from, to } = field.value.span;
    if (from >= to) return [];
    const written = writtenValueReference(state, field.key, from, to);
    return isAccessPathAt(define, from, to, read) ? [written, namedValueReference(state, field.key, from, to)] : [written];
  });
}

function characterAliasReferences(
  defineName: string,
  property: SyntaxNode,
  read: ReadText,
): RefRange[] {
  const assigned: SparkDeclaration = { modifier: "define", type: "character", name: defineName, property: "aliases" };
  const list = listValue(property);
  if ("loose" in list) {
    const values = list.loose;
    return values.length === 0
      ? []
      : [SparkdownAnnotation.mark<Reference>({ declaration: "character_alias", assigned }).range(values[0]!.from, values.at(-1)!.to)];
  }
  const references: RefRange[] = [];
  for (const entry of list.entries) {
    if (entry.length === 0) continue;
    const string = entry.length === 1 && STRING_INDEX.has(entry[0]!.name) ? entry[0]! : null;
    const content = string ? findChildByName(string, `${string.name}_content`) : null;
    const node = content ?? string;
    references.push(
      SparkdownAnnotation.mark<Reference>(
        node
          ? {
              declaration: "character_alias",
              symbolIds: [CHARACTER_ALIAS_ID + (content ? processLuauEscapes(read(content.from, content.to)) : "")],
              assigned,
              kind: "write",
            }
          : { declaration: "character_alias", assigned },
      ).range(node?.from ?? entry[0]!.from, node?.to ?? entry.at(-1)!.to),
    );
  }
  return references;
}

function characterPropertyReferences(
  defineName: string,
  propName: string,
  propertyNode: SyntaxNode,
  read: ReadText,
): RefRange[] {
  if (propName === "aliases") {
    return characterAliasReferences(defineName, propertyNode, read);
  }
  if (propName === "name") {
    const references: RefRange[] = [];
    const written = propertyValueCandidates(propertyNode).opNode;
    const stringNode = written && getDescendent("LuauDoubleQuotedString", written);
    const contentNode = stringNode ? getDescendent("LuauDoubleQuotedString_content", stringNode) : null;
    if (contentNode) {
      const value = processLuauEscapes(read(contentNode.from, contentNode.to));
      references.push(
        SparkdownAnnotation.mark<Reference>({
          declaration: "speakername",
          symbolIds: ["character.?.name=" + value],
          kind: "write",
        }).range(contentNode.from, contentNode.to),
      );
    }
    const literal = contentNode ? null : written && getDescendent("LuauStoryTextLiteral", written);
    const run = literal ? storyTextRun(literal as SyntaxNode, { read }) : undefined;
    if (run) {
      references.push(
        SparkdownAnnotation.mark<Reference>({
          declaration: "speakername",
          symbolIds: ["character.?.name=" + run.text],
          kind: "write",
        }).range(run.from, run.to),
      );
    }
    return references;
  }
  if (propName === "avatar") {
    const written = propertyValueCandidates(propertyNode).opNode;
    const stringNode = written && getDescendent(["LuauDoubleQuotedString", "LuauSingleQuotedString"], written);
    const contentNode = stringNode
      ? getDescendent(["LuauDoubleQuotedString_content", "LuauSingleQuotedString_content"], stringNode)
      : null;
    const value = contentNode ? processLuauEscapes(read(contentNode.from, contentNode.to)) : "";
    if (contentNode && value) {
      const types = ["filteredimage", "layeredimage", "image"];
      return [
        SparkdownAnnotation.mark<Reference>({
          selectors: [{ types, name: value, displayType: "image" }],
          symbolIds: types.map((type) => `${type}.${value}`),
          kind: "read",
          linkable: true,
        }).range(contentNode.from, contentNode.to),
      ];
    }
  }
  return [];
}

function typewriterPropertyReferences(
  propName: string,
  propertyNode: SyntaxNode,
  read: ReadText,
): RefRange[] {
  if (propName !== "tilde_effect" && propName !== "colon_effect") {
    return [];
  }
  const values = assignmentValues(propertyNode);
  const stringNode =
    values.length === 1 && STRING_INDEX.has(values[0]!.name) ? values[0]! : null;
  const contentNode = stringNode
    ? findChildByName(stringNode, `${stringNode.name}_content`)
    : null;
  const value = contentNode
    ? processLuauEscapes(read(contentNode.from, contentNode.to))
    : "";
  if (!contentNode || !value) {
    return [];
  }
  return [
    SparkdownAnnotation.mark<Reference>({
      symbolIds: [`texteffect.${value}`],
      kind: "read",
      linkable: true,
    }).range(contentNode.from, contentNode.to),
  ];
}

export function collectDefinePropertyReferences(
  nodeRef: SparkdownSyntaxNodeRef,
  state: DefineTraversalState,
  read: ReadText,
): RefRange[] {
  const path = containerPath(nodeRef.node.parent, state, read);
  const key = path && defineKeyToken(nodeRef.node, read);
  if (!path || !key) return [];
  const references: RefRange[] = [structKeyReference(state, [...path, key.text], key.text, key.node)];
  if (state.defineType === "style") references.push(...ruleNameReferences(nodeRef.node, key.node, read));
  if (path.length > 0 || key.paren) return references;
  const blockKey = propertyKeyNode(nodeRef.node);
  const propName = key.text;
  if (blockKey && propName !== "aliases") return references;
  if (!blockKey && propName !== "aliases") {
    references.push(...assignedValueReferences(state, propName, assignmentValues(nodeRef.node)));
  }
  if (state.defineType === "character") {
    references.push(...characterPropertyReferences(state.defineName, propName, nodeRef.node, read));
  }
  if (state.defineType === "typewriter") {
    references.push(...typewriterPropertyReferences(propName, nodeRef.node, read));
  }
  return references;
}
