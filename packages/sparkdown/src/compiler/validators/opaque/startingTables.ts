import { constantNumber } from "../../lower/define/configDefineEval";
import { HIDDEN_LINES } from "../../typecheck/bridge/LuauDocumentChecker";
import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatAssign,
  AstStatFor,
  AstStatForIn,
  AstStatFunction,
  AstStatLocal,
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
  type AstLocal,
  type AstStatBlock,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import { literalType } from "./definitionAnnotationTypes";

const HIDDEN = new Location(new Position(HIDDEN_LINES, 0), new Position(HIDDEN_LINES, 0));

const MOST_PARTS = 500;

const COMPUTED = "\u0001computed ";
const UNSURE = `${COMPUTED}?`;
const CAST = "\u0001cast";
const TEXT_KEY = `${COMPUTED}string`;
const ITEM = "\u0001item";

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

interface Link {
  name: string;
  uri: string;
  path: FieldPath | undefined;
  isShared?: boolean;
}

export interface OwnFile {
  uri: string;
  at: Location;
  isWritten: boolean;
}

interface SamePlace {
  read: AstExpr;
  isShared: boolean;
}

interface Choices {
  ifTrue: readonly AstExpr[];
  others: readonly AstExpr[];
}

interface Followed {
  uri: string;
  links: readonly Link[];
  from: AstExpr | AstType;
  isTyped?: boolean;
}

const withSharedLinks = (followed: Followed): Followed => ({ ...followed, links: followed.links.map((link) => ({ ...link, isShared: true })) });

const typeNamed = (name: string): AstTypeReference => new AstTypeReference(HIDDEN, undefined, name, undefined, HIDDEN);

const ANY = typeNamed("any");

const valueOf = (type: AstType, at = HIDDEN): AstExpr => new AstExprTypeAssertion(at, new AstExprTypeAssertion(at, new AstExprConstantNil(at), ANY), type);

const textKey = (key: string): AstExpr => new AstExprConstantString(HIDDEN, key, QuoteStyle.QuotedSimple);

function functionType(): AstType {
  const several = new AstTypePackVariadic(HIDDEN, ANY);
  return new AstTypeFunction(HIDDEN, [], [], [], { types: [], tailType: several }, [], several);
}

const isNamedKey = ({ key }: AstExprTableItem): boolean => key instanceof AstExprConstantString;

const field = (holder: AstExpr, key: string): AstExpr => new AstExprIndexName(HIDDEN, holder, key, HIDDEN, HIDDEN.begin, ".");

const itemAt = (holder: AstExpr, key: AstExpr): AstExpr => new AstExprIndexExpr(HIDDEN, holder, key);

function partsIfTrue(expr: AstExpr): readonly AstExpr[] {
  if (expr instanceof AstExprGroup) return partsIfTrue(expr.expr);
  if (!(expr instanceof AstExprBinary) || (expr.op !== BinaryOp.Or && expr.op !== BinaryOp.And)) return [expr];
  return [...(expr.op === BinaryOp.Or ? partsIfTrue(expr.left) : []), ...partsIfTrue(expr.right)];
}

function choicesOf(expr: AstExpr): Choices | undefined {
  if (expr instanceof AstExprIfElse) return { ifTrue: [], others: [expr.trueExpr, expr.falseExpr] };
  return expr instanceof AstExprBinary && expr.op === BinaryOp.Or ? { ifTrue: partsIfTrue(expr.left), others: [expr.right] } : undefined;
}

const stepOf = (item: AstExprTableItem): string => (item.key instanceof AstExprConstantString ? item.key.value : isNumbered(item) ? ITEM : COMPUTED);

const isStep = (written: string, step: string): boolean => written === step || (written.startsWith(COMPUTED) && (step === COMPUTED || (step === ITEM && written !== TEXT_KEY)));

const isFalsy = (value: AstExpr | AstType): boolean => value instanceof AstExprConstantNil || (value instanceof AstExprConstantBool && !value.value);

const isNumbered = ({ kind, key }: AstExprTableItem): boolean => kind === TableItemKind.List || (key !== undefined && constantNumber(key) !== null);

const itemNamed = ({ items }: AstExprTable, name: string): AstExprTableItem | undefined => items.findLast(({ key }) => key instanceof AstExprConstantString && key.value === name);

const startsUnknown = ({ from, links }: Followed): boolean => links.at(-1)?.path?.length === 0 && (from instanceof AstExprConstantNil || (from instanceof AstExprTable && from.items.length === 0));

const holdsUnion = (type: AstType): boolean =>
  type instanceof AstTypeUnion || (type instanceof AstTypeTable && [...type.props.map((prop) => prop.type), ...(type.indexer ? [type.indexer.resultType] : [])].some(holdsUnion));

const holdsTable = (type: AstType): boolean => type instanceof AstTypeTable || (type instanceof AstTypeUnion && type.types.some(holdsTable));

const KEY_TYPES: Readonly<Record<string, string>> = { n: "number", s: "string" };

const plainName = (type: AstType): string => (type instanceof AstTypeReference && type.prefix === undefined && Object.values(KEY_TYPES).includes(type.name) ? type.name : "?");

function placeText(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGlobal) return expr.name;
  if (expr instanceof AstExprLocal) return expr.local.name;
  if (!(expr instanceof AstExprIndexName)) return undefined;
  const holder = placeText(expr.expr);
  return holder && `${holder}.${expr.index}`;
}

const LISTING_CALLS: ReadonlySet<string> = new Set(["pairs", "ipairs", "next"]);

const isListing = (func: AstExpr | undefined): boolean => func instanceof AstExprGlobal && LISTING_CALLS.has(func.name);

function eachOf([listed, given]: readonly AstExpr[]): AstExpr | undefined {
  const isCall = listed instanceof AstExprCall && isListing(listed.func);
  const holder = isCall ? listed.args[0] : isListing(listed) ? given : listed;
  return holder && itemAt(holder, new AstExprConstantNil(HIDDEN));
}

interface LocalUses {
  isOnlyKey(local: AstLocal): boolean;
  isSetAgain(local: AstLocal): boolean;
}

function localUsesIn(root: AstStatBlock): LocalUses {
  const uses = new Map<AstLocal, AstExprLocal[]>();
  const holders = new Map<AstExpr, string | undefined>();
  const setAgain = new Set<AstLocal>();
  visitAst(root, {
    visit(node) {
      if (node instanceof AstExprLocal) uses.set(node.local, [...(uses.get(node.local) ?? []), node]);
      if (node instanceof AstExprIndexExpr) holders.set(node.index, placeText(node.expr));
      if (node instanceof AstStatAssign) for (const target of node.vars) if (target instanceof AstExprLocal) setAgain.add(target.local);
      return true;
    },
  });
  const isOnlyKey = (local: AstLocal): boolean => {
    const places = new Set((uses.get(local) ?? []).map((use) => holders.get(use)));
    return !places.has(undefined) && places.size < 2;
  };
  return { isOnlyKey, isSetAgain: (local) => setAgain.has(local) };
}

export function writtenFieldsIn(root: AstStatBlock): ReadonlyMap<string, readonly FieldPath[]> {
  const found = new Map<string, FieldPath[]>();
  const localValues = new Map<AstLocal, AstExpr[]>();
  const give = (local: AstLocal, value: AstExpr | undefined) => value && localValues.set(local, [...(localValues.get(local) ?? []), value]);
  const keyTypes = new Map<AstLocal, string>();
  const { isOnlyKey, isSetAgain } = localUsesIn(root);
  const typeKeys = (local: AstLocal, type: string) => keyTypes.set(local, local.annotation ? plainName(local.annotation) : type);
  const typeOfKey = (key: AstExpr): string => {
    if (key instanceof AstExprGroup) return typeOfKey(key.expr);
    return (key instanceof AstExprLocal && keyTypes.get(key.local)) || KEY_TYPES[literalType(key) ?? ""] || "?";
  };
  const keyOf = (key: AstExpr): string => (key instanceof AstExprConstantString ? key.value : constantNumber(key) === null ? `${COMPUTED}${typeOfKey(key)}` : ITEM);
  const add = (target: AstExpr, inner: FieldPath, through = new Set<AstLocal>()) => {
    if (target instanceof AstExprLocal && !through.has(target.local)) {
      through.add(target.local);
      for (const value of localValues.get(target.local) ?? []) add(value, inner, through);
    }
    if (target instanceof AstExprTypeAssertion && inner.length > 0 && !inner.includes(CAST)) add(target.expr, [CAST]);
    if (target instanceof AstExprGroup || target instanceof AstExprTypeAssertion) add(target.expr, inner, through);
    else if (target instanceof AstExprIndexName) add(target.expr, [target.index, ...inner], through);
    else if (target instanceof AstExprIndexExpr) add(target.expr, [keyOf(target.index), ...inner], through);
    else if (inner.length > 0) {
      const name = target instanceof AstExprGlobal ? target.name : target instanceof AstExprLocal && target.local.isConst ? target.local.name : undefined;
      if (name !== undefined) found.set(name, [...(found.get(name) ?? []), inner]);
    }
  };
  visitAst(root, {
    visit(node) {
      if (node instanceof AstExprFunction) node.args.forEach((local) => typeKeys(local, isOnlyKey(local) ? "unknown" : "?"));
      if (node instanceof AstStatFor) typeKeys(node.variable, "number");
      if (node instanceof AstStatForIn && node.vars[1]) give(node.vars[1], eachOf(node.values));
      if (node instanceof AstStatLocal) {
        node.vars.forEach((local, at) => {
          give(local, node.values[at]);
          typeKeys(local, node.values[at] && !isSetAgain(local) ? typeOfKey(node.values[at]!) : "?");
        });
      }
      if (node instanceof AstExprCall && node.func instanceof AstExprGlobal && node.func.name === "rawset" && node.args.length > 1) add(node.args[0]!, [keyOf(node.args[1]!)]);
      if (node instanceof AstStatAssign) {
        node.vars.forEach((target, at) => (target instanceof AstExprLocal ? give(target.local, node.values[at]) : add(target, [])));
      }
      if (node instanceof AstStatFunction) add(node.name, []);
      return true;
    },
  });
  return found;
}

class StartingTables {
  private parts = 0;
  private words = 0;
  private unread = 0;
  private isUnsure = false;

  constructor(
    private readonly sources: StartSources,
    private readonly reading: StartReading,
    private readonly own?: OwnFile,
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

  ownValueFrom(value: AstExpr, uri: string): AstExpr | undefined {
    const followed = this.follow({ uri, from: value, links: [] });
    const place = followed && this.placeBy(followed, 0);
    if (!place || startsUnknown(followed) || followed.links.some((other) => other.uri !== uri)) return undefined;
    const given = this.ownValue(followed, place);
    return this.words > 0 && !this.isUnsure && this.parts <= MOST_PARTS ? given : undefined;
  }

  private placeBy({ links }: Followed, outside: number): SamePlace | undefined {
    const link = links.slice(outside).find(({ uri, path }) => path && uri === this.own?.uri);
    return link && { read: link.path!.reduce(field, new AstExprGlobal(HIDDEN, link.name)), isShared: false };
  }

  private ownTable(followed: Followed, table: AstExprTable, place: SamePlace): AstExpr {
    const { read, isShared } = place;
    if (++this.parts > MOST_PARTS) return this.asRead(place);
    const { words } = this;
    const items = table.items
      .filter((item) => !(item.key instanceof AstExprConstantString) || itemNamed(table, item.key.value) === item)
      .map((item) => this.ownItem(followed, item, place));
    if (this.words === words && !isShared) return this.asRead(place);
    const grown = [...new Set(followed.links.flatMap((link) => this.grownKeys(table, link)))];
    this.isUnsure ||= followed.links.some((link) => this.addedKeys(link).includes(CAST));
    this.isUnsure ||= grown.length > 0 && (followed.isTyped === true || followed.links.some((link) => link.isShared && this.grownKeys(table, link).length > 0));
    this.isUnsure ||= grown.includes(UNSURE) || (this.own?.isWritten === true && grown.some((key) => key.startsWith(COMPUTED)));
    const added = grown.map((key): AstExprTableItem => {
      if (!key.startsWith(COMPUTED)) return { kind: TableItemKind.Record, key: textKey(key), value: this.asRead({ read: field(read, key), isShared }) };
      const computed = valueOf(typeNamed(key.slice(COMPUTED.length)));
      return { kind: TableItemKind.General, key: computed, value: this.asRead({ read: itemAt(read, computed), isShared }) };
    });
    return new AstExprTable(this.at, [...items, ...added]);
  }

  private ownItem(followed: Followed, written: AstExprTableItem, { read, isShared }: SamePlace): AstExprTableItem {
    const { key } = written;
    const outside = followed.links.length;
    const inside = this.inside(followed, written);
    const held = this.follow(key instanceof AstExprConstantString ? inside : withSharedLinks(inside));
    const shared = (at: AstExpr): SamePlace => (held && this.placeBy(held, outside)) ?? { read: at, isShared: true };
    if (key instanceof AstExprConstantString) {
      const at = field(read, key.value);
      return { kind: TableItemKind.Record, key: textKey(key.value), value: this.ownValue(held, isShared ? shared(at) : { read: at, isShared }) };
    }
    if (isNumbered(written)) return { kind: TableItemKind.List, key: undefined, value: this.ownValue(held, shared(itemAt(read, new AstExprConstantNumber(HIDDEN, 1)))) };
    const computed = this.ownKey(followed, key!);
    return { kind: TableItemKind.General, key: computed, value: this.ownValue(held, shared(itemAt(read, computed))) };
  }

  private ownKey(followed: Followed, key: AstExpr): AstExpr {
    this.isUnsure ||= this.own?.isWritten === true;
    const named = this.follow({ ...followed, from: key });
    const place = named && this.placeBy(named, followed.links.length);
    if (place) return this.asRead(place);
    const type = named && !(named.from instanceof AstType) ? this.plainType(named, named.from) : ANY;
    this.isUnsure ||= type === ANY;
    return valueOf(type);
  }

  private ownValue(followed: Followed | undefined, place: SamePlace): AstExpr {
    if (!followed) return this.asRead(place);
    const { from } = followed;
    const { isShared } = place;
    if (startsUnknown(followed)) return isShared ? valueOf(ANY, this.at) : this.asRead(place);
    if (from instanceof AstExprTable) return this.ownTable(followed, from, place);
    if (isShared && (from instanceof AstType || this.definitionAt(from instanceof AstExprSparkdownNew && from.definition ? from.definition : from))) return this.sharedValue(followed, place);
    if (from instanceof AstType || from instanceof AstExprFunction) return this.asRead(place);
    const choices = choicesOf(from);
    if (choices) return this.ownChoice(followed, choices, place);
    const type = this.plainType(followed, from);
    if (type instanceof AstTypeSingletonString || type instanceof AstTypeSingletonBool) this.words += 1;
    return type === ANY ? this.asRead(place) : valueOf(type, this.at);
  }

  private sharedValue(followed: Followed, place: SamePlace): AstExpr {
    const { unread } = this;
    const value = this.placed(this.valueFrom(followed));
    return this.unread === unread ? value : this.asRead(place);
  }

  private ownChoice(followed: Followed, { ifTrue, others }: Choices, place: SamePlace): AstExpr {
    if (++this.parts > MOST_PARTS) return this.asRead(place);
    const outside = withSharedLinks(followed);
    const follow = (from: AstExpr) => this.follow({ ...outside, from });
    const choices = [...ifTrue.map(follow).filter((choice) => !choice || !isFalsy(choice.from)), ...others.map(follow)];
    return choices
      .map((choice) => this.ownValue(choice, (choice && this.placeBy(choice, followed.links.length)) ?? { read: place.read, isShared: true }))
      .reduce((either, or) => new AstExprIfElse(this.at, valueOf(ANY), true, either, true, or));
  }

  private get at(): Location {
    return this.own?.at ?? HIDDEN;
  }

  private placed(value: AstExpr): AstExpr {
    return valueOf(new AstTypeTypeof(HIDDEN, value), this.at);
  }

  private asRead({ read }: SamePlace): AstExpr {
    return this.placed(read);
  }

  private follow(start: Followed): Followed | undefined {
    const { from, uri, links } = start;
    if (from instanceof AstExprGroup) return this.follow({ ...start, from: from.expr });
    if (from instanceof AstExprTypeAssertion) return this.typed({ uri, links, from: from.annotation }, from.annotation, from.expr);
    if (from instanceof AstExprGlobal) return this.followName(from.name, links);
    if (from instanceof AstExprLocal) return links.length > 0 && from.local.isConst ? this.followName(from.local.name, links) : undefined;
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
    return started && this.isKnown(started) ? { ...started, isTyped: true } : isUnion ? undefined : followed;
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
    return item && this.follow(this.inside(holder, item, start.links.length));
  }

  private inside({ uri, links, isTyped }: Followed, item: AstExprTableItem, outside = 0): Followed {
    const step = stepOf(item);
    return { uri, from: item.value, isTyped, links: links.map((link, at) => (at < outside ? link : { ...link, path: link.path && [...link.path, step] })) };
  }

  private definitionAt(expr: AstExpr | AstType): AstExpr | undefined {
    if (!(expr instanceof AstExprIndexName) || !(expr.expr instanceof AstExprGlobal)) return undefined;
    const { name } = expr.expr;
    return this.sources.isDefinition(name, expr.index) ? new AstExprIndexName(HIDDEN, new AstExprGlobal(HIDDEN, name), expr.index, HIDDEN, HIDDEN.begin, ".") : undefined;
  }

  private valueFrom(followed: Followed): AstExpr {
    const { from, uri } = followed;
    if (startsUnknown(followed)) return valueOf(ANY);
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
    if (!isComplete || this.parts > MOST_PARTS || followed.links.some((link) => this.grownKeys(table, link).length > 0)) return valueOf(ANY);
    const items = table.items
      .filter((item) => !(item.key instanceof AstExprConstantString) || itemNamed(table, item.key.value) === item)
      .map((item): AstExprTableItem => {
        const held = this.follow(this.inside(followed, item));
        const value = held ? this.valueFrom(held) : valueOf(ANY);
        return item.key instanceof AstExprConstantString ? { kind: TableItemKind.Record, key: textKey(item.key.value), value } : { kind: TableItemKind.List, key: undefined, value };
      });
    return new AstExprTable(HIDDEN, items);
  }

  private addedKeys({ name, uri, path }: Link): string[] {
    if (!path) return [];
    return this.sources.writtenFields(uri, name).flatMap((written) => (written.length > path.length && path.every((key, at) => isStep(written[at]!, key)) ? [written[path.length]!] : []));
  }

  private grownKeys(table: AstExprTable, link: Link): string[] {
    return this.addedKeys(link).filter((key) => key !== ITEM && key !== CAST && !table.items.some((item) => isStep(key, stepOf(item))));
  }

  private written(type: AstType, aliases: Aliases, through: ReadonlySet<string> = new Set()): AstType {
    const inside = (part: AstType) => this.written(part, aliases, through);
    if (type instanceof AstTypeGroup) return inside(type.type);
    if (type instanceof AstTypeUnion) return new AstTypeUnion(HIDDEN, type.types.map(inside));
    if (type instanceof AstTypeOptional) return typeNamed("nil");
    if (type instanceof AstTypeSingletonString) return new AstTypeSingletonString(HIDDEN, type.value);
    if (type instanceof AstTypeSingletonBool) return new AstTypeSingletonBool(HIDDEN, type.value);
    if (type instanceof AstTypeReference) return this.reference(type, aliases, through);
    if (!(type instanceof AstTypeTable) || ++this.parts > MOST_PARTS) return this.leftOut();
    const props = type.props.map(({ name, type: held, access }) => ({ name, location: HIDDEN, type: inside(held), access }));
    const { indexer } = type;
    return new AstTypeTable(HIDDEN, props, indexer && { indexType: inside(indexer.indexType), resultType: inside(indexer.resultType), location: HIDDEN, access: indexer.access });
  }

  private reference({ prefix, name, parameters }: AstTypeReference, aliases: Aliases, through: ReadonlySet<string>): AstType {
    if (prefix !== undefined || parameters.length > 0 || through.has(name)) return this.leftOut();
    const alias = aliases.get(name);
    if (alias) return ++this.parts > MOST_PARTS ? this.leftOut() : this.written(alias, aliases, new Set([...through, name]));
    return OWN_TYPES.has(name) || this.own ? typeNamed(name) : ANY;
  }

  private leftOut(): AstType {
    this.unread += 1;
    return ANY;
  }
}

export const startingTable = (sources: StartSources, value: AstExpr, uri: string, reading: StartReading): AstType | undefined => new StartingTables(sources, reading).typeFrom(value, uri);

export const startingWords = (sources: StartSources, value: AstExpr, onlyAnnotated: boolean, own: OwnFile): AstExpr | undefined => new StartingTables(sources, { onlyAnnotated, keepsWords: true }, own).ownValueFrom(value, own.uri);
