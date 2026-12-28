import {
  AstStatTypeAlias,
  AstTypeGroup,
  AstTypeIntersection,
  AstTypeOptional,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeUnion,
  type AstGenericType,
  type AstType,
  type AstTypeOrPack,
} from "../../typecheck/luau/Ast";
import { mergeNames } from "../../syntax/definitionShapes";
import type { WrittenNames } from "../../types/definitionTypes";
import type { LowerContext } from "../context";
import type { FileDeclaration } from "../luau/fileDeclarations";
import { rawContext } from "../memo/recordingContext";

interface NamedType {
  names: WrittenNames;
  isNumber: boolean;
}

type TypeArguments = ReadonlyMap<string, NamedType>;

const TYPES_WITHOUT_NAMES: ReadonlySet<string> = new Set(["number", "string", "boolean", "nil", "never"]);

const MOST_TABLES = 500;

export const ANY_NAMES: WrittenNames = Object.freeze({ unknown: true });

const NO_NAMES: WrittenNames = Object.freeze({});

const ANY: NamedType = { names: ANY_NAMES, isNumber: false };

const NO_ARGUMENTS: TypeArguments = new Map();

export class WrittenNamesReader {
  protected readonly _found = new Map<string, FileDeclaration | undefined>();
  protected readonly _within: AstStatTypeAlias[] = [];
  protected _tables = 0;

  constructor(
    protected readonly ctx: LowerContext,
    protected readonly at: number,
  ) {}

  namesOf(type: AstType | undefined): WrittenNames {
    this._tables = 0;
    return type ? this.read(type, NO_ARGUMENTS).names : ANY_NAMES;
  }

  protected read(type: AstType, given: TypeArguments): NamedType {
    if (type instanceof AstTypeGroup) return this.read(type.type, given);
    if (type instanceof AstTypeReference) return this.ofReference(type, given);
    return { names: this.ofType(type, given), isNumber: false };
  }

  protected ofType(type: AstType, given: TypeArguments): WrittenNames {
    if (type instanceof AstTypeTable) return this.ofTable(type, given);
    if (type instanceof AstTypeUnion || type instanceof AstTypeIntersection) {
      return type.types.map((part) => this.read(part, given).names).reduce(mergeNames, NO_NAMES);
    }
    const hasNoNames = type instanceof AstTypeOptional || type instanceof AstTypeSingletonBool || type instanceof AstTypeSingletonString;
    return hasNoNames ? NO_NAMES : ANY_NAMES;
  }

  protected ofTable({ props, indexer }: AstTypeTable, given: TypeArguments): WrittenNames {
    if (++this._tables > MOST_TABLES) return ANY_NAMES;
    const named = new Map<string, WrittenNames>();
    for (const { name, type } of props) named.set(name, mergeNames(named.get(name) ?? NO_NAMES, this.read(type, given).names));
    const keys = Object.fromEntries(named);
    if (!indexer) return { keys };
    const inner = this.read(indexer.resultType, given).names;
    return this.read(indexer.indexType, given).isNumber ? { keys, items: inner } : { keys, open: inner };
  }

  protected ofReference(reference: AstTypeReference, given: TypeArguments): NamedType {
    const { name, prefix, parameters } = reference;
    if (prefix !== undefined) return ANY;
    const argument = given.get(name);
    if (argument) return argument;
    const declaration = this.find(name);
    if (!declaration) {
      if (TYPES_WITHOUT_NAMES.has(name)) return { names: NO_NAMES, isNumber: name === "number" };
      return parameters.length > 0 ? ANY : { names: { unknown: true, kinds: [name] }, isNumber: false };
    }
    const alias = declaration.statement();
    if (!(alias instanceof AstStatTypeAlias) || this._within.filter((outer) => outer === alias).length > 1) return ANY;
    const passed = this.argumentsOf(alias.generics, parameters, given);
    this._within.push(alias);
    const found = this.read(alias.type, passed);
    this._within.pop();
    return found;
  }

  protected argumentsOf(generics: readonly AstGenericType[], parameters: readonly AstTypeOrPack[], given: TypeArguments): TypeArguments {
    const passed = new Map<string, NamedType>();
    for (const [i, { name, defaultValue }] of generics.entries()) {
      const argument = parameters[i]?.type;
      passed.set(name, argument ? this.read(argument, given) : defaultValue ? this.read(defaultValue, passed) : ANY);
    }
    return passed;
  }

  protected find(name: string): FileDeclaration | undefined {
    if (this._found.has(name)) return this._found.get(name);
    const declaration = rawContext(this.ctx).fileDeclarations?.find("typeDeclaration", name);
    this._found.set(name, declaration);
    this.ctx.recordRead?.({ kind: "typeDeclaration", value: `${name}=${declaration?.text ?? ""}`, node: name, from: this.at });
    return declaration;
  }
}
