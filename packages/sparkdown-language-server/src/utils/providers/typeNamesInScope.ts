import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { findChildByName, flowBlockHolding, nodeNameSet, parentInStatement, scopeOf, statementHolding, topLevelNodes } from "@impower/sparkdown/src/compiler/syntax";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { type CompletionItem, CompletionItemKind } from "vscode-languageserver";

const TYPE_DECLARATIONS: ReadonlySet<string> = nodeNameSet([
  "LuauDataTypeDeclaration",
  "LuauSparkdownExplicitDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
]);

const ELSE_BLOCKS: ReadonlySet<string> = nodeNameSet([
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
]);

export interface TypeNamesInScope {
  builtin: readonly string[];
  aliases: readonly string[];
}

const BUILTIN_TYPES: readonly string[] = GRAMMAR_DEFINITION.variables.LUAU_PRIMITIVE_TYPES;

export const typeNameItem = (label: string): CompletionItem =>
  BUILTIN_TYPES.includes(label)
    ? { label, kind: CompletionItemKind.Keyword, labelDetails: { description: "built-in type" } }
    : { label, kind: CompletionItemKind.TypeParameter, labelDetails: { description: "type" } };

const declaredTypeName = (node: SyntaxNode): SyntaxNode | undefined => {
  const declaration = TYPE_DECLARATIONS.has(node.name)
    ? node
    : node.name === "LuauSparkdownExplicitStatement"
      ? getDescendent([...TYPE_DECLARATIONS], node)
      : undefined;
  return declaration && getDescendent(["LuauTypeName", "LuauTypeFunctionName"], declaration);
};

const genericNames = (declaration: SyntaxNode): SyntaxNode[] => {
  const names: SyntaxNode[] = [];
  const content = findChildByName(declaration, "LuauGenericsDeclaration_content");
  for (let node = content?.firstChild ?? null; node; node = node.nextSibling) {
    const name = getDescendent("LuauTypeName", node);
    if (name) names.push(name);
  }
  return names;
};

const typeNamesOfBlocksAround = (inner: SyntaxNode): SyntaxNode[] => {
  const names: SyntaxNode[] = [];
  let within = inner;
  for (let block = parentInStatement(inner); block; block = parentInStatement(block)) {
    for (let node = ELSE_BLOCKS.has(within.name) ? null : block.firstChild; node; node = node.nextSibling) {
      const name = declaredTypeName(node);
      if (name) names.push(name);
      else if (node.name === "LuauGenericsDeclaration") names.push(...genericNames(node));
    }
    within = block;
  }
  return names;
};

const isReadWithItsFlow = (node: SyntaxNode, read: (from: number, to: number) => string): boolean =>
  node.name === "LuauFunctionDefinition" ? scopeOf(node, read) === "local" : node.name !== "LuauDefine";

const flowReadAt = (statement: SyntaxNode): SyntaxNode | null => {
  const block = flowBlockHolding(statement);
  return statement.name === "LuauEndKeyword" && block?.parent ? flowBlockHolding(block.parent) : block;
};

export const typeNamesInScope = (
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): TypeNamesInScope => {
  const holding = statementHolding(tree.resolveInner(offset, -1));
  const flow = holding && isReadWithItsFlow(holding, read) ? flowReadAt(holding) : null;
  const inFlow: string[] = [];
  const outside: string[] = [];
  for (const node of topLevelNodes(tree)) {
    const name = declaredTypeName(node);
    if (!name) continue;
    const block = flowBlockHolding(node);
    if (!block) outside.push(read(name.from, name.to));
    else if (block.from === flow?.from) inFlow.push(read(name.from, name.to));
  }
  const aliases = new Set([...inFlow, ...outside]);
  for (const { from, to } of typeNamesOfBlocksAround(tree.resolveInner(offset, -1))) aliases.add(read(from, to));
  return { builtin: BUILTIN_TYPES, aliases: [...aliases] };
};
