import type { SyntaxNode } from "@lezer/common";
import { writtenKeyNode } from "@impower/sparkdown/src/compiler/syntax/declarations";
import { defineHeader, defineMemberContent, propertyAnnotation } from "@impower/sparkdown/src/compiler/syntax/defineSyntax";
import { blockLevel, levelOpenAnnotations, propertyBlock } from "@impower/sparkdown/src/compiler/syntax/definitionAnnotations";
import { createSparkdownParser } from "@impower/sparkdown/src/compiler/syntax/parser";
import { readLuauFile } from "@impower/sparkdown/src/compiler/typecheck/bridge/readLuauAst";
import {
  type AstType,
  AstStatTypeAlias,
  AstTypeGroup,
  AstTypeOptional,
  AstTypeReference,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeUnion,
} from "@impower/sparkdown/src/compiler/typecheck/luau/Ast";
import { BUILTINS_PRELUDE, compilePrelude } from "../compilePrelude";
import { ANY, array, type DefinitionType, named, NIL, table, type TableType, typeOfValue, union, word } from "./definitionType";

type Struct = Record<string, unknown>;

export interface BuiltinTypes {
  definitions: Map<string, TableType>;
  values: Map<string, Struct>;
}

export const typeAliasesIn = (source: string): string =>
  source
    .split(/^(?=define |type )/m)
    .filter((statement) => statement.startsWith("type "))
    .join("");

export function readBuiltinTypes(source = BUILTINS_PRELUDE): BuiltinTypes {
  const read = (node: SyntaxNode) => source.slice(node.from, node.to);
  const aliases = new Map<string, AstType>();

  const parseAliases = (text: string) => {
    const tree = createSparkdownParser("inmemory:///types.luau").parse(text);
    const { root, errors } = readLuauFile(tree, text);
    if (errors.length) throw new Error(`Cannot read the type in ${JSON.stringify(text)}: ${JSON.stringify(errors)}`);
    return root.body.filter((statement) => statement instanceof AstStatTypeAlias);
  };

  const convert = (type: AstType): DefinitionType => {
    if (type instanceof AstTypeGroup) return convert(type.type);
    if (type instanceof AstTypeOptional) return NIL;
    if (type instanceof AstTypeUnion) return union(type.types.map(convert));
    if (type instanceof AstTypeSingletonString) return word(type.value);
    if (type instanceof AstTypeReference) {
      const alias = aliases.get(type.name);
      return alias ? convert(alias) : named(type.name);
    }
    if (type instanceof AstTypeTable) {
      const { indexer, props } = type;
      const key = indexer && convert(indexer.indexType);
      if (key?.kind === "named" && key.name === "number" && props.length === 0) return array(convert(indexer!.resultType));
      return table(
        props.map((prop) => [prop.name, convert(prop.type)]),
        indexer && convert(indexer.resultType),
      );
    }
    throw new Error(`The built-in definitions use a type this test cannot read: ${type.kind}`);
  };

  for (const alias of parseAliases(typeAliasesIn(source))) aliases.set(alias.name, alias.type);

  const annotated = (annotation: SyntaxNode): DefinitionType =>
    convert(parseAliases(`type T = ${read(annotation).replace(/^\s*:/, "")}`)[0]!.type);

  const keyOf = (property: SyntaxNode) => read(writtenKeyNode(property)!).replace(/^\["|"\]$/g, "").trim();

  const levelType = (level: SyntaxNode, value: Struct): TableType => {
    const properties: [string, DefinitionType][] = [];
    let isOpen = false;
    for (let child = level.firstChild; child; child = child.nextSibling) {
      if (child.name === "LuauDefineOpenMark") isOpen = true;
      if (child.name !== "LuauPropertyDefinition") continue;
      const key = keyOf(child);
      if (!key.startsWith("$")) properties.push([key, propertyType(child, value[key])]);
    }
    const [open] = levelOpenAnnotations(level);
    return table(properties, open ? annotated(open) : isOpen ? ANY : undefined);
  };

  const propertyType = (property: SyntaxNode, value: unknown): DefinitionType => {
    const annotation = propertyAnnotation(property);
    if (annotation) return annotated(annotation);
    const block = propertyBlock(property);
    const level = block && blockLevel(block);
    return level && !Array.isArray(value) ? levelType(level, value as Struct) : typeOfValue(value);
  };

  const context: Record<string, Record<string, Struct>> = compilePrelude(() => source).program.context ?? {};
  const definitions = new Map<string, TableType>();
  const values = new Map<string, Struct>();
  for (let node = createSparkdownParser().parse(source).topNode.firstChild; node; node = node.nextSibling) {
    const header = node.name === "LuauDefine" && defineHeader(node);
    const level = header && defineMemberContent(node);
    if (!level) continue;
    const definition = read(header).trim();
    const [kind, name = "$default"] = definition.split(".") as [string, string?];
    const value = context[kind]?.[name];
    if (!value) throw new Error(`The compiled built-ins have no ${definition}`);
    values.set(definition, value);
    if (name === "$default" || kind === "config") definitions.set(definition, levelType(level, value));
  }
  return { definitions, values };
}
