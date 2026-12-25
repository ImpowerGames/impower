import { readdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { STORY_TEXT_KEY } from "@impower/sparkdown/src/display/storyParts";
import ts from "typescript";
import { ANY, array, type DefinitionType, named, NIL, optional, table, type TableType, union, withoutMembers, word } from "./definitionType";

const GAME = resolve(dirname(fileURLToPath(import.meta.url)), "../../../src/game");
const MODULES = join(GAME, "modules");
const CORE_BUILTINS = join(GAME, "core/types/CoreBuiltins.ts");

const VALIDATED_WHEN_READ: ReadonlyMap<string, string> = new Map([["config.assets", "AssetsConfig"]]);

const isBuiltins = (name: string) => name.endsWith("Builtins");

export interface EngineTypes {
  definitions: Map<string, DefinitionType>;
  unread: string[];
}

export function readEngineTypes(): EngineTypes {
  const typeFiles = readdirSync(MODULES, { recursive: true, encoding: "utf8" })
    .map((file) => join(MODULES, file))
    .filter((file) => basename(dirname(file)) === "types" && file.endsWith(".ts"))
    .sort();
  const files = [...typeFiles, CORE_BUILTINS];
  const program = ts.createProgram(files, {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  });
  const checker = program.getTypeChecker();
  const converted = new Map<ts.Type, DefinitionType>();
  const typeOf = (symbol: ts.Symbol) => checker.getTypeOfSymbol(symbol);

  const convert = (type: ts.Type): DefinitionType => {
    const known = converted.get(type) ?? read(type);
    converted.set(type, known);
    return known;
  };

  const read = (type: ts.Type): DefinitionType => {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return ANY;
    if (type.isStringLiteral()) return word(type.value);
    if (type.flags & ts.TypeFlags.StringLike) return named("string");
    if (type.flags & ts.TypeFlags.NumberLike) return named("number");
    if (type.flags & ts.TypeFlags.BooleanLike) return named("boolean");
    if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) return NIL;
    if (type.isUnion()) return union(type.types.map(convert));
    if (type.flags & ts.TypeFlags.NonPrimitive) return named("table");
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      return array(union(checker.getTypeArguments(type as ts.TypeReference).map(convert)));
    }
    if (type.getProperty(STORY_TEXT_KEY)) return named("StoryText");
    const kind = type.getProperty("$type");
    const kindType = kind && typeOf(kind);
    return kindType?.isStringLiteral() ? named(kindType.value) : tableOf(type);
  };

  const tableOf = (type: ts.Type): TableType => {
    const properties = checker
      .getPropertiesOfType(type)
      .filter(({ name }) => !name.startsWith("$"))
      .map((property): [string, DefinitionType] => {
        const value = convert(typeOf(property));
        return [property.name, property.flags & ts.SymbolFlags.Optional ? optional(value) : value];
      });
    const values = checker.getIndexInfoOfType(type, ts.IndexKind.String);
    return table(properties, values && withoutMembers(convert(values.type), properties.map(([, value]) => value)));
  };

  const definitionOf = (type: ts.Type): DefinitionType => (convert(type) === ANY ? ANY : tableOf(type));

  const declarations = files.flatMap((file) =>
    program
      .getSourceFile(file)!
      .statements.filter((statement) => ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
      .map(({ name }) => ({ file, name: name.text, symbol: checker.getSymbolAtLocation(name)! })),
  );
  const declaredType = (name: string) =>
    checker.getDeclaredTypeOfSymbol(declarations.find((declaration) => declaration.name === name)!.symbol);

  const definitions = new Map<string, DefinitionType>();
  for (const { name: builtins } of declarations.filter(({ name }) => isBuiltins(name))) {
    for (const kind of checker.getPropertiesOfType(declaredType(builtins))) {
      const records = checker.getNonNullableType(typeOf(kind));
      const everyName = checker.getIndexInfoOfType(records, ts.IndexKind.String);
      if (everyName) definitions.set(kind.name, definitionOf(everyName.type));
      else {
        for (const name of checker.getPropertiesOfType(records)) {
          const definition = `${kind.name}.${name.name}`;
          const validated = VALIDATED_WHEN_READ.get(definition);
          definitions.set(definition, definitionOf(validated ? declaredType(validated) : typeOf(name)));
        }
      }
    }
  }

  const used = new Set<ts.Symbol>();
  const use = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const named = checker.getSymbolAtLocation(node);
      const symbol = named && named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named;
      const declaration = declarations.find((declared) => declared.symbol === symbol);
      if (!declaration || used.has(declaration.symbol)) return;
      used.add(declaration.symbol);
      declaration.symbol.declarations!.forEach(use);
    }
    ts.forEachChild(node, use);
  };
  for (const { name, symbol } of declarations) if (isBuiltins(name)) symbol.declarations!.forEach(use);

  const fileName = (file: string) => relative(MODULES, file).split(sep).join("/").replace("/types/", "/").replace(".ts", "");
  const unread = typeFiles.flatMap((file) => {
    const declared = declarations.filter((declaration) => declaration.file === file && !isBuiltins(declaration.name));
    const unused = declared.filter(({ symbol }) => !used.has(symbol));
    return unused.length === declared.length && unused.length > 0
      ? [fileName(file)]
      : unused.map(({ name }) => `${fileName(file)}: ${name}`);
  });
  return { definitions, unread };
}
