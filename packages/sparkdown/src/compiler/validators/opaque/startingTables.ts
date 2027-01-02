import { constantNumber } from "../../lower/define/configDefineEval";
import { HIDDEN_LINES } from "../../typecheck/bridge/LuauDocumentChecker";
import {
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprTable,
  AstExprTypeAssertion,
  AstType,
  AstTypeFunction,
  AstTypeGroup,
  AstTypeOptional,
  AstTypePackVariadic,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeTypeof,
  AstTypeUnion,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  type AstExpr,
  type AstExprTableItem,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import { literalType } from "./definitionAnnotationTypes";
import { COMPUTED, type FieldPath, isItemKey, isSameKey, keysIn, type WrittenField } from "./writtenFields";

export const HIDDEN = new Location(new Position(HIDDEN_LINES, 0), new Position(HIDDEN_LINES, 0));

export const MOST_PARTS = 500;

const SCALAR_TYPES: Readonly<Record<string, string>> = { n: "number", s: "string", b: "boolean", t: "StoryText", nil: "nil" };

const OWN_TYPES: ReadonlySet<string> = new Set(["number", "string", "boolean", "nil", "any", "unknown", "never", "StoryText"]);

export type Aliases = ReadonlyMap<string, AstType>;

export interface DeclaredStart {
  uri: string;
  value: AstExpr | undefined;
  annotation: AstType | undefined;
}

export interface StartSources {
  startOf(name: string): DeclaredStart | undefined;
  aliasesIn(uri: string): Aliases;
  writtenFields(uri: string, name: string): readonly WrittenField[];
  isDefinition(type: string, name: string): boolean;
}

export interface StartReading {
  onlyAnnotated: boolean;
  keepsWords: boolean;
}

interface Link {
  name: string;
  uri: string;
  path: FieldPath;
}

export interface Followed {
  uri: string;
  links: readonly Link[];
  from: AstExpr | AstType;
}

const typeNamed = (name: string): AstTypeReference => new AstTypeReference(HIDDEN, undefined, name, undefined, HIDDEN);

export const ANY = typeNamed("any");

export const valueOf = (type: AstType, at = HIDDEN): AstExpr => new AstExprTypeAssertion(at, new AstExprTypeAssertion(at, new AstExprConstantNil(at), ANY), type);

export const textKey = (key: string): AstExpr => new AstExprConstantString(HIDDEN, key, QuoteStyle.QuotedSimple);

function functionType(): AstType {
  const several = new AstTypePackVariadic(HIDDEN, ANY);
  return new AstTypeFunction(HIDDEN, [], [], [], { types: [], tailType: several }, [], several);
}

const isNamedKey = ({ key }: AstExprTableItem): boolean => key instanceof AstExprConstantString;

export const isNumbered = ({ kind, key }: AstExprTableItem): boolean => kind === TableItemKind.List || (key !== undefined && constantNumber(key) !== null);

export const itemNamed = ({ items }: AstExprTable, name: string): AstExprTableItem | undefined => items.findLast(({ key }) => key instanceof AstExprConstantString && key.value === name);

export const startsUnknown = ({ from, links }: Followed): boolean => links.at(-1)?.path.length === 0 && (from instanceof AstExprConstantNil || (from instanceof AstExprTable && from.items.length === 0));

const holdsUnion = (type: AstType): boolean =>
  type instanceof AstTypeUnion || (type instanceof AstTypeTable && [...type.props.map((prop) => prop.type), ...(type.indexer ? [type.indexer.resultType] : [])].some(holdsUnion));

const holdsTable = (type: AstType): boolean => type instanceof AstTypeTable || (type instanceof AstTypeUnion && type.types.some(holdsTable));

function onlyValue([first, ...others]: readonly (AstExpr | undefined)[]): AstExpr {
  const isKnown = first !== undefined && (others.length === 0 || [first, ...others].every((value) => value && literalType(value) === "n"));
  return isKnown ? first : valueOf(ANY);
}

export class StartingTables {
  protected parts = 0;

  constructor(
    private readonly sources: StartSources,
    private readonly reading: StartReading,
  ) {}

  typeFrom(value: AstExpr, uri: string): AstType | undefined {
    const followed = this.follow({ uri, from: value, links: [] });
    if (!followed || followed.links.every((link) => link.uri === uri) || startsUnknown(followed)) return undefined;
    const { from } = followed;
    const isWritten = from instanceof AstType;
    if (!isWritten && (this.reading.onlyAnnotated || !(from instanceof AstExprTable))) return undefined;
    const type = isWritten ? this.written(from, this.sources.aliasesIn(followed.uri)) : new AstTypeTypeof(HIDDEN, this.valueFrom(followed));
    return this.parts <= MOST_PARTS && (!isWritten || holdsTable(type)) ? type : undefined;
  }

  protected follow(start: Followed): Followed | undefined {
    const { from, uri, links } = start;
    if (from instanceof AstExprGroup) return this.follow({ ...start, from: from.expr });
    if (from instanceof AstExprTypeAssertion) return this.typed({ uri, links, from: from.annotation }, from.annotation, from.expr);
    if (from instanceof AstExprGlobal) return this.followName(from.name, links);
    if (from instanceof AstExprLocal) return links.length > 0 && from.local.isConst && from.local.functionDepth === 0 ? this.followName(from.local.name, links) : undefined;
    if (this.definitionAt(from)) return start;
    if (from instanceof AstExprIndexName) return this.followKey(start, from.expr, from.index);
    if (from instanceof AstExprIndexExpr && from.index instanceof AstExprConstantString) return this.followKey(start, from.expr, from.index.value);
    return start;
  }

  private followName(name: string, links: readonly Link[]): Followed | undefined {
    const start = links.some((link) => link.name === name) ? undefined : this.sources.startOf(name);
    if (!start) return undefined;
    const { uri, annotation, value } = start;
    const next = { uri, links: [...links, { name, uri, path: [] }] };
    if (annotation) return this.typed({ ...next, from: annotation }, annotation, value);
    return value && this.follow({ ...next, from: value });
  }

  private typed(followed: Followed, annotation: AstType, value: AstExpr | undefined): Followed | undefined {
    const type = this.written(annotation, this.sources.aliasesIn(followed.uri));
    const isUnion = type instanceof AstTypeUnion;
    if (!holdsUnion(type) || (this.reading.onlyAnnotated && !isUnion)) return followed;
    const started = value && !this.reading.onlyAnnotated ? this.follow({ ...followed, from: value }) : undefined;
    return started && this.isKnown(started) ? started : isUnion ? undefined : followed;
  }

  private isKnown(followed: Followed): boolean {
    const { from } = followed;
    return from instanceof AstType || from instanceof AstExprTable || this.plainType(followed, from) !== ANY;
  }

  private followKey(start: Followed, held: AstExpr, key: string): Followed | undefined {
    const holder = this.follow({ ...start, from: held });
    if (!holder) return undefined;
    const { from, uri } = holder;
    if (from instanceof AstType) {
      const type = this.written(from, this.sources.aliasesIn(uri));
      const found = type instanceof AstTypeTable ? type.props.find(({ name }) => name === key) : undefined;
      return found && { ...holder, from: found.type };
    }
    if (!(from instanceof AstExprTable) || from.items.some((item) => !isNamedKey(item) && !isNumbered(item))) return undefined;
    const item = itemNamed(from, key);
    return item && this.follow(this.inside(holder, item.value, key, start.links.length));
  }

  protected inside({ uri, links }: Followed, value: AstExpr, key: string, outside = 0): Followed {
    return { uri, from: value, links: links.map((link, at) => (at < outside ? link : { ...link, path: [...link.path, key] })) };
  }

  protected definitionAt(expr: AstExpr | AstType): AstExpr | undefined {
    if (!(expr instanceof AstExprIndexName) || !(expr.expr instanceof AstExprGlobal)) return undefined;
    const { name } = expr.expr;
    return this.sources.isDefinition(name, expr.index) ? new AstExprIndexName(HIDDEN, new AstExprGlobal(HIDDEN, name), expr.index, HIDDEN, HIDDEN.begin, ".") : undefined;
  }

  protected valueFrom(followed: Followed): AstExpr {
    const { from, uri } = followed;
    if (startsUnknown(followed)) return valueOf(ANY);
    if (from instanceof AstType) return valueOf(this.written(from, this.sources.aliasesIn(uri)));
    if (from instanceof AstExprTable) return this.tableFrom(followed, from);
    return this.definitionAt(from instanceof AstExprSparkdownNew && from.definition ? from.definition : from) ?? valueOf(this.plainType(followed, from));
  }

  protected plainType(followed: Followed, from: AstExpr): AstType {
    if (this.reading.keepsWords && from instanceof AstExprConstantString) return new AstTypeSingletonString(HIDDEN, from.value);
    if (this.reading.keepsWords && from instanceof AstExprConstantBool) return new AstTypeSingletonBool(HIDDEN, from.value);
    const scalar = SCALAR_TYPES[literalType(from) ?? ""];
    if (scalar !== undefined) return typeNamed(scalar);
    if (constantNumber(from) !== null) return typeNamed("number");
    if (from instanceof AstExprFunction) return functionType();
    return from instanceof AstExprInterpString || from instanceof AstExprSparkdownInterpString || this.isJoined(followed, from) ? typeNamed("string") : ANY;
  }

  private isJoined(followed: Followed, from: AstExpr): boolean {
    if (!(from instanceof AstExprBinary) || from.op !== BinaryOp.Concat) return false;
    return [from.left, from.right].every((part) => {
      const value = this.follow({ ...followed, from: part });
      if (!value) return false;
      const type = value.from instanceof AstType ? value.from : this.plainType(value, value.from);
      return type instanceof AstTypeSingletonString || (type instanceof AstTypeReference && (type.name === "string" || type.name === "number"));
    });
  }

  private tableFrom(followed: Followed, table: AstExprTable): AstExpr {
    this.parts += 1;
    const isComplete = table.items.every((item) => isNamedKey(item) || isNumbered(item));
    const added = isComplete && this.parts <= MOST_PARTS ? this.fieldsAdded(table, followed) : undefined;
    if (!added) return valueOf(ANY);
    const keys = new Map([...keysIn(table), ...added]);
    const items = [...keys.keys()]
      .filter((item) => added.has(item) || !(item.key instanceof AstExprConstantString) || itemNamed(table, item.key.value) === item)
      .map((item): AstExprTableItem => {
        const held = this.follow(this.inside(followed, item.value, keys.get(item)!));
        const value = held ? this.valueFrom(held) : valueOf(ANY);
        return item.key instanceof AstExprConstantString ? { kind: TableItemKind.Record, key: textKey(item.key.value), value } : { kind: TableItemKind.List, key: undefined, value };
      });
    return new AstExprTable(HIDDEN, items);
  }

  private fieldsAdded(table: AstExprTable, { uri: tableUri, links }: Followed): ReadonlyMap<AstExprTableItem, string> | undefined {
    const isList = table.items.length > 0 && table.items.every(isNumbered);
    const added = new Map<string, Set<AstExpr | undefined>>();
    for (const { name, uri, path } of links) {
      for (const { path: at, value } of this.sources.writtenFields(uri, name)) {
        const key = at[path.length];
        const isWhole = at.length === path.length + 1;
        if (key === undefined || isItemKey(key) || itemNamed(table, key) || !path.every((step, index) => isSameKey(step, at[index]))) continue;
        if (key === COMPUTED && (isList || !isWhole)) continue;
        if (key === COMPUTED || isList) return undefined;
        added.set(key, (added.get(key) ?? new Set()).add(isWhole && uri === tableUri ? value : undefined));
      }
    }
    return new Map([...added].map(([key, values]) => [{ kind: TableItemKind.Record, key: textKey(key), value: onlyValue([...values]) }, key]));
  }

  private written(type: AstType, aliases: Aliases, through: ReadonlySet<string> = new Set()): AstType {
    const inside = (part: AstType) => this.written(part, aliases, through);
    if (type instanceof AstTypeGroup) return inside(type.type);
    if (type instanceof AstTypeUnion) return new AstTypeUnion(HIDDEN, type.types.map(inside));
    if (type instanceof AstTypeOptional) return typeNamed("nil");
    if (type instanceof AstTypeSingletonString) return new AstTypeSingletonString(HIDDEN, type.value);
    if (type instanceof AstTypeSingletonBool) return new AstTypeSingletonBool(HIDDEN, type.value);
    if (type instanceof AstTypeReference) return this.reference(type, aliases, through);
    if (!(type instanceof AstTypeTable) || ++this.parts > MOST_PARTS) return ANY;
    const props = type.props.map(({ name, type: held, access }) => ({ name, location: HIDDEN, type: inside(held), access }));
    const { indexer } = type;
    return new AstTypeTable(HIDDEN, props, indexer && { indexType: inside(indexer.indexType), resultType: inside(indexer.resultType), location: HIDDEN, access: indexer.access });
  }

  private reference({ prefix, name, parameters }: AstTypeReference, aliases: Aliases, through: ReadonlySet<string>): AstType {
    if (prefix !== undefined || parameters.length > 0 || through.has(name)) return ANY;
    const alias = aliases.get(name);
    if (alias) return ++this.parts > MOST_PARTS ? ANY : this.written(alias, aliases, new Set([...through, name]));
    return OWN_TYPES.has(name) ? typeNamed(name) : ANY;
  }
}

export const startingTable = (sources: StartSources, value: AstExpr, uri: string, reading: StartReading): AstType | undefined => new StartingTables(sources, reading).typeFrom(value, uri);
