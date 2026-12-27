import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { storyTextRun } from "@impower/sparkdown/src/compiler/lower";
import { runOperandNameSpan } from "@impower/sparkdown/src/compiler/story";
import { isBuiltInTagName, parseStoryTag } from "@impower/sparkdown/src/display/storyTags";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  defineHeader,
  defineKindNode,
  inPlainDefineKey,
  isDefineMemberContent,
  propertyKeyEnd,
  propertyKeyNode,
  statementHolding,
} from "@impower/sparkdown/src/compiler/syntax";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { SyntaxNode, Tree } from "@lezer/common";
import { Position } from "vscode-languageserver";
import { type Range } from "vscode-languageserver-textdocument";

export interface SymbolSpan {
  name: SparkdownNodeName;
  from: number;
  to: number;
}

const storyTextNameSpan = (
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  offset: number,
): SymbolSpan | undefined => {
  const literal = stack.find((n) => n.name === "LuauStoryTextLiteral");
  const run = literal ? storyTextRun(literal.node as SyntaxNode, { read: (from, to) => document.read(from, to) }) : undefined;
  if (!literal || !run || offset < run.from || offset > run.to) {
    return undefined;
  }
  return { name: literal.name, from: run.from, to: run.to };
};

const findCharacterNameValue = (
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  offset: number,
):
  | { symbol: SymbolSpan; nameRange: Range; canRename: true }
  | undefined => {
  const contentNode =
    stack.find(
      (n) =>
        n.name === "LuauDoubleQuotedString_content" ||
        n.name === "LuauSingleQuotedString_content",
    ) ?? storyTextNameSpan(document, stack, offset);
  if (!contentNode) {
    return undefined;
  }
  const propertyDefinition = stack.find(
    (n) => n.name === "LuauPropertyDefinition",
  );
  if (
    !propertyDefinition ||
    !isDefineMemberContent(propertyDefinition.node.parent) ||
    contentNode.from < propertyKeyEnd(propertyDefinition.node)
  ) {
    return undefined;
  }
  const keyNode = propertyKeyNode(propertyDefinition.node);
  if (keyNode && keyNode.name !== "LuauVariableName") {
    return undefined;
  }
  const assignmentBegin = keyNode
    ? null
    : getDescendent(["LuauVariableAssignment_begin", "LuauSparkdownExplicitVariableAssignment_begin"], propertyDefinition.node);
  const propertyNameNode = keyNode ?? (assignmentBegin ? getDescendent("LuauVariableName", assignmentBegin) : null);
  const propertyName = propertyNameNode
    ? document.read(propertyNameNode.from, propertyNameNode.to).trim()
    : "";
  if (keyNode && propertyName !== "aliases") {
    return undefined;
  }
  const named = propertyName === "name" && contentNode.name !== "LuauSingleQuotedString_content";
  const aliased = propertyName === "aliases" && contentNode.name !== "LuauStoryTextLiteral";
  if (!named && !aliased) {
    return undefined;
  }
  const defineNode = stack.find((n) => n.name === "LuauDefine");
  if (!defineNode) {
    return undefined;
  }
  const kindNode = defineKindNode(defineNode.node);
  if (
    !kindNode ||
    document.read(kindNode.from, kindNode.to).trim() !== "character"
  ) {
    return undefined;
  }
  return {
    symbol: contentNode,
    nameRange: document.range(contentNode.from, contentNode.to),
    canRename: true,
  };
};

const findEffectTagName = (
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
  offset: number,
):
  | { symbol: SymbolSpan; nameRange: Range; canRename: true }
  | undefined => {
  const textCommand = stack.find((n) => n.name === "TextCommand");
  const control = stack.find((n) => n.name === "TextCommandControl");
  if (
    !textCommand ||
    !control ||
    inPlainDefineKey(textCommand.node, (from, to) => document.read(from, to))
  ) {
    return undefined;
  }
  const tag = parseStoryTag(document.read(textCommand.from + 1, textCommand.to - 1));
  if (!tag || isBuiltInTagName(tag.name)) {
    return undefined;
  }
  const from = tag.closes ? control.from + 1 : control.from;
  const to = control.to;
  if (from >= to || offset < from || offset > to || document.read(from, to) !== tag.name) {
    return undefined;
  }
  return {
    symbol: { name: control.name, from, to },
    nameRange: document.range(from, to),
    canRename: true,
  };
};

const findTypewriterEffectValue = (
  document: SparkdownDocument,
  stack: GrammarSyntaxNode<SparkdownNodeName>[],
):
  | { symbol: SymbolSpan; nameRange: Range; canRename: true }
  | undefined => {
  const contentNode = stack.find(
    (n) =>
      n.name === "LuauDoubleQuotedString_content" ||
      n.name === "LuauSingleQuotedString_content",
  );
  if (!contentNode || contentNode.from >= contentNode.to) {
    return undefined;
  }
  const propertyDefinition = stack.find(
    (n) => n.name === "LuauPropertyDefinition",
  );
  if (
    !propertyDefinition ||
    !isDefineMemberContent(propertyDefinition.node.parent) ||
    contentNode.from < propertyKeyEnd(propertyDefinition.node)
  ) {
    return undefined;
  }
  if (propertyKeyNode(propertyDefinition.node)) {
    return undefined;
  }
  const assignmentBegin = getDescendent(
    ["LuauVariableAssignment_begin", "LuauSparkdownExplicitVariableAssignment_begin"],
    propertyDefinition.node,
  );
  const propertyNameNode = assignmentBegin
    ? getDescendent("LuauVariableName", assignmentBegin)
    : null;
  const propertyName = propertyNameNode
    ? document.read(propertyNameNode.from, propertyNameNode.to).trim()
    : "";
  if (propertyName !== "tilde_effect" && propertyName !== "colon_effect") {
    return undefined;
  }
  const defineNode = stack.find((n) => n.name === "LuauDefine");
  if (!defineNode) {
    return undefined;
  }
  const kindNode = defineKindNode(defineNode.node);
  const header = defineHeader(defineNode.node);
  const nameNode = header ? getDescendent("LuauDefineName", header) : null;
  const defineType = kindNode
    ? document.read(kindNode.from, kindNode.to).trim()
    : nameNode
      ? document.read(nameNode.from, nameNode.to).trim()
      : "";
  if (defineType !== "typewriter") {
    return undefined;
  }
  return {
    symbol: contentNode,
    nameRange: document.range(contentNode.from, contentNode.to),
    canRename: true,
  };
};

export const getSymbol = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  position: Position,
): {
  symbol?: SymbolSpan;
  nameRange?: Range;
  canRename?: boolean;
} => {
  if (!document || !tree) {
    return {};
  }
  const offset = document.offsetAt(position);
  const stacks = [
    getStack<SparkdownNodeName>(tree, offset, 1),
    getStack<SparkdownNodeName>(tree, offset, -1),
  ];
  for (const stack of stacks) {
    const characterNameValue = findCharacterNameValue(document, stack, offset);
    if (characterNameValue) {
      return characterNameValue;
    }
    const effectTagName = findEffectTagName(document, stack, offset);
    if (effectTagName) {
      return effectTagName;
    }
    const typewriterEffectValue = findTypewriterEffectValue(document, stack);
    if (typewriterEffectValue) {
      return typewriterEffectValue;
    }
    const symbol = stack.find(
      (n) =>
        n.name === "LuauFunctionName" ||
        n.name === "SceneDeclarationName" ||
        n.name === "BranchDeclarationName" ||
        n.name === "LabelDeclarationName" ||
        n.name === "DivertPartName" ||
        n.name === "LuauDefineName" ||
        n.name === "LuauDefineParentName" ||
        n.name === "LuauDefineKindName" ||
        n.name === "LuauNewKindName" ||
        n.name === "LuauNewClassName" ||
        n.name === "BuiltinComponentName" ||
        n.name === "CustomComponentName" ||
        n.name === "LuauSparkleElementName" ||
        n.name === "LuauSparkleEntryElementName" ||
        n.name === "LuauSparkleClassName" ||
        n.name === "LuauSparkleSlotName" ||
        n.name === "LuauSparkleSlotLayoutName" ||
        n.name === "ComponentName" ||
        n.name === "PropertyName" ||
        n.name === "SelectorPropertyNamePart" ||
        n.name === "LuauKeyframeSelector" ||
        n.name === "SelectorStateName" ||
        n.name === "LuauVariableName" ||
        n.name === "DialogueCharacterName" ||
        n.name === "DialogueCharacterSpeaker" ||
        n.name === "AssetCommandFileName" ||
        n.name === "AssetCommandTarget" ||
        n.name === "NameValue" ||
        n.name === "RunContent",
    );
    if (symbol) {
      const symbolRange = document.range(symbol.from, symbol.to);
      if (symbol.name === "RunContent") {
        const [start, end] = runOperandNameSpan(
          document.read(symbol.from, symbol.to),
        );
        const nameRange = document.range(symbol.from + start, symbol.from + end);
        return { symbol, nameRange, canRename: true };
      }
      return { symbol, nameRange: symbolRange, canRename: symbol.name !== "LuauSparkleSlotName" };
    }
  }

  const leftStack = getStack<SparkdownNodeName>(
    tree,
    document.offsetAt(position),
    1,
  );
  const rightStack = getStack<SparkdownNodeName>(
    tree,
    document.offsetAt(position),
    -1,
  );

  const textSymbol = leftStack[0] || rightStack[0];
  if (textSymbol && statementHolding(textSymbol)) {
    const textSymbolRange = document.range(textSymbol.from, textSymbol.to);
    const name = document.read(textSymbol.from, textSymbol.to);
    if (name.trim()) {
      return { symbol: textSymbol, nameRange: textSymbolRange };
    }
  }
  return {};
};
