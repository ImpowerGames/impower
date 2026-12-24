import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { findChildByName, nodeNameSet } from "@impower/sparkdown/src/compiler/syntax";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";

const FLOW_HEADERS: ReadonlySet<string> = nodeNameSet(["Scene", "Branch"]);

const TYPE_DECLARATIONS: ReadonlySet<string> = nodeNameSet([
  "LuauDataTypeDeclaration",
  "LuauSparkdownExplicitDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
]);

const READ_WITHOUT_THEIR_FLOW: ReadonlySet<string> = nodeNameSet(["LuauDefine", "LuauFunctionDefinition"]);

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
  for (let block = inner.parent; block?.parent; block = block.parent) {
    for (let node = ELSE_BLOCKS.has(within.name) ? null : block.firstChild; node; node = node.nextSibling) {
      const name = declaredTypeName(node);
      if (name) names.push(name);
      else if (node.name === "LuauGenericsDeclaration") names.push(...genericNames(node));
    }
    within = block;
  }
  return names;
};

export const typeNamesInScope = (
  tree: Tree,
  offset: number,
  read: (from: number, to: number) => string,
): TypeNamesInScope => {
  const levels: { names: string[]; reached: boolean }[] = [{ names: [], reached: true }];
  const aliases = new Set<string>();
  const closeLevel = () => {
    const level = levels.pop()!;
    if (level.reached) level.names.forEach((name) => aliases.add(name));
  };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (FLOW_HEADERS.has(node.name)) {
      levels.push({ names: [], reached: false });
    } else if (node.name === "LuauEndKeyword" && levels.length > 1) {
      closeLevel();
    } else {
      const name = declaredTypeName(node);
      if (name) levels.at(-1)!.names.push(read(name.from, name.to));
    }
    const holdsOffset = node.from < offset && (node.nextSibling?.from ?? tree.length) >= offset;
    if (holdsOffset && !READ_WITHOUT_THEIR_FLOW.has(node.name)) {
      for (const level of levels) level.reached = true;
    }
  }
  while (levels.length > 0) closeLevel();
  for (const { from, to } of typeNamesOfBlocksAround(tree.resolveInner(offset, -1))) aliases.add(read(from, to));
  return { builtin: GRAMMAR_DEFINITION.variables.LUAU_PRIMITIVE_TYPES, aliases: [...aliases] };
};
