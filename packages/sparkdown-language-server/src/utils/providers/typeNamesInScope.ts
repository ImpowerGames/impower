import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type Tree } from "@lezer/common";

const FLOW_HEADERS: ReadonlySet<string> = new Set<SparkdownNodeName>(["Scene", "Branch"]);

const TYPE_DECLARATIONS: ReadonlySet<string> = new Set<SparkdownNodeName>([
  "LuauDataTypeDeclaration",
  "LuauSparkdownExplicitDataTypeDeclaration",
  "LuauFunctionTypeDeclaration",
]);

export interface TypeNamesInScope {
  builtin: readonly string[];
  aliases: readonly string[];
}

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
      const declaration = TYPE_DECLARATIONS.has(node.name)
        ? node
        : node.name === "LuauSparkdownExplicitStatement"
          ? getDescendent([...TYPE_DECLARATIONS], node)
          : undefined;
      const name = declaration && getDescendent(["LuauTypeName", "LuauTypeFunctionName"], declaration);
      if (name) levels.at(-1)!.names.push(read(name.from, name.to));
    }
    if (node.from < offset && (node.nextSibling?.from ?? tree.length) >= offset) {
      for (const level of levels) level.reached = true;
    }
  }
  while (levels.length > 0) closeLevel();
  return { builtin: GRAMMAR_DEFINITION.variables.LUAU_PRIMITIVE_TYPES, aliases: [...aliases] };
};
