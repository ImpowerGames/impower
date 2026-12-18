import { SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { storyTextRun } from "@impower/sparkdown/src/compiler/lower/expression/lowerStoryText";
import { runOperandNameSpan } from "@impower/sparkdown/src/compiler/utils/runOperand";
import { GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { defineKindNode, isDefineMemberContent, propertyKeyNode } from "@impower/sparkdown/src/compiler/utils/defineParts";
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
  if (!propertyDefinition || !isDefineMemberContent(propertyDefinition.node.parent)) {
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
  const stacks = [
    getStack<SparkdownNodeName>(tree, document.offsetAt(position), 1),
    getStack<SparkdownNodeName>(tree, document.offsetAt(position), -1),
  ];
  for (const stack of stacks) {
    const characterNameValue = findCharacterNameValue(document, stack, document.offsetAt(position));
    if (characterNameValue) {
      return characterNameValue;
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
        n.name === "StylingDeclarationScalarPropertyName" ||
        n.name === "DeclarationScalarPropertyKey" ||
        n.name === "BuiltinComponentName" ||
        n.name === "CustomComponentName" ||
        n.name === "LuauSparkleElementName" ||
        n.name === "LuauSparkleEntryElementName" ||
        n.name === "LuauSparkleClassName" ||
        n.name === "ComponentName" ||
        n.name === "PropertyName" ||
        n.name === "SelectorPropertyNamePart" ||
        n.name === "LuauKeyframeSelector" ||
        n.name === "SelectorStateName" ||
        n.name === "LuauVariableName" ||
        n.name === "TypeName" ||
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
      return { symbol, nameRange: symbolRange, canRename: true };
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
  if (textSymbol?.name !== "sparkdown") {
    if (textSymbol) {
      const textSymbolRange = document.range(textSymbol.from, textSymbol.to);
      const name = document.read(textSymbol.from, textSymbol.to);
      if (name.trim()) {
        return { symbol: textSymbol, nameRange: textSymbolRange };
      }
    }
  }
  return {};
};
