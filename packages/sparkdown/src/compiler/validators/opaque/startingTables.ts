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
  AstExprSparkdownNew,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatAssign,
  AstStatFunction,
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
  visitAst,
  type AstExpr,
  type AstExprTableItem,
  type AstStatBlock,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import { literalType } from "./definitionAnnotationTypes";

const HIDDEN = new Location(new Position(HIDDEN_LINES, 0), new Position(HIDDEN_LINES, 0));

const MOST_PARTS = 500;

const SCALAR_TYPES: Readonly<Record<string, string>> = { n: "number", s: "string", b: "boolean", t: "StoryText", nil: "nil" };

const OWN_TYPES: ReadonlySet<string> = new Set(["number", "string", "boolean", "nil", "any", "unknown", "never", "StoryText"]);

export type Aliases = ReadonlyMap<string, AstType>;

export type FieldPath = readonly string[];

export interface DeclaredStart {
  uri: string;
  value: AstExpr | undefined;
  annotation: AstType | undefined;
}

export interface StartSources {
  startOf(name: string): DeclaredStart | undefined;
  aliasesIn(uri: string): Aliases;
  writtenFields(uri: string, name: string): readonly FieldPath[];
  isDefinition(type: string, name: string): boolean;
}

export interface StartReading {
  onlyAnnotated: boolean;
  keepsWords: boolean;
}

interface Followed {
  uri: string;
  through: ReadonlySet<string>;
  from: AstExpr | AstType;
  holder?: { name: string; path: FieldPath };
}

const typeNamed = (name: string): AstTypeReference => new AstTypeReference(HIDDEN, undefined, name, undefined, HIDDEN);

const ANY = typeNamed("any");

const valueOf = (type: AstType): AstExpr => new AstExprTypeAssertion(HIDDEN, new AstExprTypeAssertion(HIDDEN, new AstExprConstantNil(HIDDEN), ANY), type);

const textKey = (key: string): AstExpr => new AstExprConstantString(HIDDEN, key, QuoteStyle.QuotedSimple);

function functionType(): AstType {
  const several = new AstTypePackVariadic(HIDDEN, ANY);
  return new AstTypeFunction(HIDDEN, [], [], [], { types: [], tailType: several }, [], several);
}

const isNamedKey = ({ key }: AstExprTableItem): boolean => key instanceof AstExprConstantString;

const isNumbered = ({ kind, key }: AstExprTableItem): boolean => kind === TableItemKind.List || (key !== undefined && constantNumber(key) !== null);

const itemNamed = ({ items }: AstExprTable, name: string): AstExprTableItem | undefined => items.findLast(({ key }) => key instanceof AstExprConstantString && key.value === name);

const holdsTable = (type: AstType): boolean => type instanceof AstTypeTable || (type instanceof AstTypeUnion && type.types.some(holdsTable));

export function writtenFieldsIn(root: AstStatBlock): ReadonlyMap<string, readonly FieldPath[]> {
  const found = new Map<string, FieldPath[]>();
  const add = (target: AstExpr, inner: FieldPath) => {
    if (target instanceof AstExprGroup || target instanceof AstExprTypeAssertion) add(target.expr, inner);
    else if (target instanceof AstExprIndexName) add(target.expr, [target.index, ...inner]);
    else if (target instanceof AstExprIndexExpr) add(target.expr, target.index instanceof AstExprConstantString ? [target.index.value, ...inner] : []);
    else if (target instanceof AstExprGlobal && inner.length > 0) found.set(target.name, [...(found.get(target.name) ?? []), inner]);
  };
  visitAst(root, {
    visit(node) {
      if (node instanceof AstStatAssign) for (const target of node.vars) add(target, []);
      if (node instanceof AstStatFunction) add(node.name, []);
      return true;
    },
  });
  return found;
}

class StartingTables {
  private parts = 0;

  constructor(
    private readonly sources: StartSources,
    private readonly reading: StartReading,
  ) {}

  typeFrom(value: AstExpr, uri: string): AstType | undefined {
    const followed = this.follow({ uri, from: value, through: new Set() });
    if (!followed || followed.uri === uri) return undefined;
    const { from } = followed;
    const isWritten = from instanceof AstType;
    if (!isWritten && (this.reading.onlyAnnotated || !(from instanceof AstExprTable) || from.items.length === 0)) return undefined;
    const type = isWritten ? this.written(from, this.sources.aliasesIn(followed.uri)) : new AstTypeTypeof(HIDDEN, this.valueFrom(followed));
    return this.parts <= MOST_PARTS && (!isWritten || holdsTable(type)) ? type : undefined;
  }

  private follow(start: Followed): Followed | undefined {
    const { from, uri, through } = start;
    if (from instanceof AstExprGroup) return this.follow({ ...start, from: from.expr });
    if (from instanceof AstExprTypeAssertion) return { uri, through, from: from.annotation };
    if (from instanceof AstExprGlobal) return this.followName(from.name, through);
    if (from instanceof AstExprLocal) return through.size > 0 ? this.followName(from.local.name, through) : undefined;
    if (this.definitionAt(from)) return start;
    if (from instanceof AstExprIndexName) return this.followKey(start, from.expr, from.index);
    if (from instanceof AstExprIndexExpr && from.index instanceof AstExprConstantString) return this.followKey(start, from.expr, from.index.value);
    return start;
  }

  private followName(name: string, through: ReadonlySet<string>): Followed | undefined {
    const start = through.has(name) ? undefined : this.sources.startOf(name);
    const from = start?.annotation ?? start?.value;
    if (!start || !from) return undefined;
    const next = { uri: start.uri, through: new Set([...through, name]), from };
    return from instanceof AstType ? next : this.follow({ ...next, holder: { name, path: [] } });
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
    return item && this.follow(this.inside(holder, item));
  }

  private inside({ uri, through, holder }: Followed, { key, value }: AstExprTableItem): Followed {
    return { uri, through, from: value, ...(holder && key instanceof AstExprConstantString && { holder: { ...holder, path: [...holder.path, key.value] } }) };
  }

  private definitionAt(expr: AstExpr | AstType): AstExpr | undefined {
    if (!(expr instanceof AstExprIndexName) || !(expr.expr instanceof AstExprGlobal)) return undefined;
    const { name } = expr.expr;
    return this.sources.isDefinition(name, expr.index) ? new AstExprIndexName(HIDDEN, new AstExprGlobal(HIDDEN, name), expr.index, HIDDEN, HIDDEN.begin, ".") : undefined;
  }

  private valueFrom(followed: Followed): AstExpr {
    const { from, uri } = followed;
    if (from instanceof AstType) return valueOf(this.written(from, this.sources.aliasesIn(uri)));
    if (from instanceof AstExprTable) return this.tableFrom(followed, from);
    return this.definitionAt(from instanceof AstExprSparkdownNew && from.definition ? from.definition : from) ?? valueOf(this.plainType(followed, from));
  }

  private plainType(followed: Followed, from: AstExpr): AstType {
    if (this.reading.keepsWords && from instanceof AstExprConstantString) return new AstTypeSingletonString(HIDDEN, from.value);
    if (this.reading.keepsWords && from instanceof AstExprConstantBool) return new AstTypeSingletonBool(HIDDEN, from.value);
    const scalar = SCALAR_TYPES[literalType(from) ?? ""];
    if (scalar !== undefined) return typeNamed(scalar);
    if (constantNumber(from) !== null) return typeNamed("number");
    if (from instanceof AstExprFunction) return functionType();
    return from instanceof AstExprInterpString || this.isJoined(followed, from) ? typeNamed("string") : ANY;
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
    const { holder, uri } = followed;
    const isComplete = table.items.every((item) => isNamedKey(item) || isNumbered(item));
    if (!isComplete || this.parts > MOST_PARTS || (holder && this.isGrown(table, uri, holder))) return valueOf(ANY);
    const items = table.items
      .filter((item) => !(item.key instanceof AstExprConstantString) || itemNamed(table, item.key.value) === item)
      .map((item): AstExprTableItem => {
        const held = this.follow(this.inside(followed, item));
        const value = held ? this.valueFrom(held) : valueOf(ANY);
        return item.key instanceof AstExprConstantString ? { kind: TableItemKind.Record, key: textKey(item.key.value), value } : { kind: TableItemKind.List, key: undefined, value };
      });
    return new AstExprTable(HIDDEN, items);
  }

  private isGrown(table: AstExprTable, uri: string, { name, path }: NonNullable<Followed["holder"]>): boolean {
    const keys = this.sources.writtenFields(uri, name).flatMap((written) => (written.length > path.length && path.every((key, at) => written[at] === key) ? [written[path.length]!] : []));
    return keys.some((key) => itemNamed(table, key) === undefined);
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
