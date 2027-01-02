import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { constantNumber } from "../../lower/define/configDefineEval";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { isStatement } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import {
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprInterpString,
  AstExprLocal,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatLocal,
  AstStatTypeAlias,
  AstTypeGroup,
  AstTypeOptional,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeUnion,
  BinaryOp,
  TableItemKind,
  type AstExpr,
  type AstType,
} from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_VALUE } from "../inputTables";
import { type ExpectedType, UNWRITABLE } from "../tables/definitionProperties";
import { literalType } from "./definitionAnnotationTypes";
import { runsFromOne, withoutBrackets } from "./definitionLists";
import { type DefinedTarget, definitionReading } from "./definitionReadings";
import { type Aliases, startingTable } from "./startingTables";
import { mentionsIn, startingWords, type WordSources } from "./startingWords";
import type { FieldDocument } from "./storeFields";
import { type WrittenField, writtenFieldsIn } from "./writtenFields";

const HELD = "\u0001held";
const LIST_GIVEN = "\u0001list";
const TABLE_GIVEN = "\u0001table";
const IN_PLACE = "\u0001inPlace";
const NEXT_PART = "\u0002";
const NEXT_HELD = "\u0003";
const HELD_AT = "\u0004";

type Path = readonly string[];

export interface StatementPlace {
  uri: string;
  from: number;
  replaces: boolean;
}

export interface HeldFields {
  placeOf(statement: StatementPlace | undefined, target: DefinedTarget, path: Path, value: AstExpr, expected: ExpectedType): Path | undefined;
  listPlaceOf(target: DefinedTarget, expected: ExpectedType): Path;
  tablePlaceOf(target: DefinedTarget, expected: ExpectedType): Path;
  isReplaced(statement: StatementPlace | undefined, target: DefinedTarget, path: Path): boolean;
  startsEmpty(statement: StatementPlace | undefined, value: AstExpr): boolean;
  startingTypes(statement: StatementPlace | undefined, uri: string, value: AstExpr): readonly AstType[] | undefined;
  tableElsewhere(statement: StatementPlace | undefined, uri: string, value: AstExpr, keepsWords: boolean): AstType | undefined;
  valueWithWords(statement: StatementPlace | undefined, uri: string, value: AstExpr): AstExpr | undefined;
  linesOf(type: string, name: string): readonly string[];
  holdsValue(type: string, name: string, path: Path): boolean;
}

export const NOTHING_HELD: HeldFields = {
  placeOf: () => undefined,
  listPlaceOf: (_, { path }) => path,
  tablePlaceOf: (_, { path }) => [...path, TABLE_GIVEN],
  isReplaced: () => false,
  startsEmpty: () => false,
  startingTypes: () => undefined,
  tableElsewhere: () => undefined,
  valueWithWords: () => undefined,
  linesOf: () => [],
  holdsValue: () => false,
};

interface Statement extends StatementPlace {
  isDefine: boolean;
  fields: readonly ConfigField[];
  methods: readonly Path[];
}

interface StartingValue {
  uri: string;
  value: AstExpr | undefined;
  isAnnotated: boolean;
  annotation: AstType | undefined;
  mayChange: boolean;
}

interface HeldTable {
  inPlace: boolean;
  isKnown: boolean;
  fields: ReadonlyMap<string, Held>;
}

type Held = HeldTable | "value";

const UNKNOWN: HeldTable = { inPlace: false, isKnown: false, fields: new Map() };

const isAsserted = (value: AstExpr | undefined): boolean => value instanceof AstExprTypeAssertion || (value instanceof AstExprGroup && isAsserted(value.expr));

const plainType = (name: string, location: Location): AstTypeReference => new AstTypeReference(location, undefined, name, undefined, location);

const PLAIN_TYPES: ReadonlySet<string> = new Set(["number", "string", "boolean"]);

const isPlain = (annotation: AstType | undefined): boolean => annotation === undefined || (annotation instanceof AstTypeReference && PLAIN_TYPES.has(annotation.name));

function partsOf(type: AstType, aliases: Aliases, through: ReadonlySet<string> = new Set()): readonly AstType[] | undefined {
  if (type instanceof AstTypeGroup) return partsOf(type.type, aliases, through);
  if (type instanceof AstTypeUnion) {
    const parts = type.types.map((part) => partsOf(part, aliases, through));
    return parts.every((part) => part !== undefined) ? parts.flat() : undefined;
  }
  if (type instanceof AstTypeSingletonString || type instanceof AstTypeSingletonBool || type instanceof AstTypeOptional) return [type];
  if (!(type instanceof AstTypeReference) || type.prefix !== undefined || through.has(type.name)) return undefined;
  if (type.name === "nil") return [new AstTypeOptional(type.location)];
  const alias = aliases.get(type.name);
  if (alias) return partsOf(alias, aliases, new Set([...through, type.name]));
  return isPlain(type) ? [type] : undefined;
}

const joins = (type: AstType): boolean => type instanceof AstTypeSingletonString || (type instanceof AstTypeReference && type.name !== "boolean");

interface Start {
  value: AstExpr;
  uri: string;
  through: ReadonlySet<string>;
}

const isTable = (held: Held | undefined): held is HeldTable => held !== undefined && held !== "value";

const listOr = (table: HeldTable): Held => (table.isKnown && table.fields.size > 0 && runsFromOne(new Set(table.fields.keys())) ? "value" : table);

function setHeld(fields: Map<string, Held>, key: string, held: Held | undefined): void {
  if (held === undefined) fields.delete(key);
  else fields.set(key, held);
}

const placeInside = (inner: Path): string => inner.map((key) => `${NEXT_PART}${key}`).join("");

const within = (key: string, places: readonly Path[]): Path[] => places.map((place) => [key, ...place]);

function laidOver(before: Held | undefined, given: Held): Held {
  if (!isTable(given) || !isTable(before)) return given;
  const fields = new Map(before.fields);
  for (const [key, field] of given.fields) fields.set(key, laidOver(before.fields.get(key), field));
  return { inPlace: before.inPlace, isKnown: before.isKnown && given.isKnown, fields };
}

function heldAt(held: Held | undefined, path: Path): Held | undefined {
  const [key, ...inner] = path;
  if (key === undefined || held === undefined || held === "value") return held;
  return held.isKnown || held.fields.has(key) ? heldAt(held.fields.get(key), inner) : UNKNOWN;
}

function placesIn(held: Held | undefined): Path[] {
  if (held === undefined) return [];
  if (held === "value" || !held.isKnown) return [[]];
  return [...held.fields].flatMap(([key, field]) => within(key, placesIn(field)));
}

function blocksIn(held: Held | undefined): Path[] {
  if (!isTable(held) || !held.inPlace) return [];
  return [[IN_PLACE], ...[...held.fields].flatMap(([key, field]) => within(key, blocksIn(field)))];
}

function placesBefore(before: Held | undefined, path: Path, given: Held | undefined): Path[] {
  if (!isTable(before)) return [];
  if (!before.isKnown) return [[]];
  const isAlone = isTable(given) && !given.isKnown;
  const [key, ...inner] = path;
  if (key !== undefined) {
    const held = before.fields.get(key);
    return held === undefined && !before.inPlace && !isAlone ? [[]] : placesBefore(held, inner, given);
  }
  if (!before.inPlace) return isAlone ? placesIn(before) : [[]];
  return [[IN_PLACE], ...[...before.fields].flatMap(([key, field]) => within(key, placesBefore(field, [], heldAt(given, [key]))))];
}

function valueHeld(value: unknown): Held {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "value";
  return { inPlace: true, isKnown: true, fields: new Map(Object.entries(value).map(([key, field]) => [key, valueHeld(field)])) };
}

class ProgramHeldFields implements HeldFields {
  private readonly lines = new Map<string, Set<string>>();
  private readonly records = new Map<string, Held | undefined>();
  private statements: ReadonlyMap<string, readonly Statement[]> | undefined;
  private starts: ReadonlyMap<string, readonly StartingValue[]> | undefined;

  private readonly sources: WordSources = {
    startOf: (name) => this.startOf(name),
    aliasesIn: (uri) => this.aliasesIn(uri),
    writtenFields: (uri, name) => this.writtenFields(uri, name),
    mentions: (uri, name) => this.mentions(uri, name),
    isDefinition: (type, name) => this.view.entry(type, name) !== undefined,
  };

  constructor(
    private readonly documents: readonly FieldDocument[],
    private readonly isOtherName: (name: string) => boolean,
    private readonly view: ProjectReadView,
  ) {}

  placeOf(statement: StatementPlace | undefined, target: DefinedTarget, path: Path, value: AstExpr, { declaredIn, path: place, inner }: ExpectedType): Path | undefined {
    const inPlace = withoutBrackets(value) instanceof AstExprTable ? blocksIn(this.tableOf(value, true)) : [];
    const held = [...inPlace, ...(statement ? this.heldBeside(statement, target, path, value) : [])];
    if (held.length === 0) return undefined;
    const written = [...new Set(held.map((at) => [...inner, ...at].join(NEXT_PART)))].sort();
    const text = written.includes("") ? "" : written.join(NEXT_HELD);
    this.addLine(target.type, declaredIn, `H${place.join(NEXT_PART)}${HELD_AT}${text}`);
    return [...place, `${HELD}${text}`];
  }

  listPlaceOf({ type }: DefinedTarget, { declaredIn, path, inner }: ExpectedType): Path {
    const inside = placeInside(inner);
    this.addLine(type, declaredIn, `L${path.join(NEXT_PART)}${HELD_AT}${inside}`);
    return [...path, `${LIST_GIVEN}${inside}`];
  }

  tablePlaceOf({ type }: DefinedTarget, { declaredIn, path, inner }: ExpectedType): Path {
    const inside = placeInside(inner);
    if (inside) this.addLine(type, declaredIn, `G${path.join(NEXT_PART)}${HELD_AT}${inside}`);
    return [...path, `${TABLE_GIVEN}${inside}`];
  }

  private addLine(type: string, name: string, line: string): void {
    if (UNWRITABLE.test(line)) return;
    const key = `${type}.${name}`;
    this.lines.set(key, (this.lines.get(key) ?? new Set<string>()).add(line));
  }

  isReplaced(statement: StatementPlace | undefined, target: DefinedTarget, path: Path): boolean {
    const [, after] = this.statementsBeside(statement, target);
    return after.some((later) => later.replaces || heldAt(this.heldIn(later), path) !== undefined);
  }

  startsEmpty(statement: StatementPlace | undefined, value: AstExpr): boolean {
    const place = isAsserted(value) ? undefined : withoutBrackets(value);
    const start = statement && place instanceof AstExprGlobal ? this.startOf(place.name) : undefined;
    const table = start?.value && withoutBrackets(start.value);
    return start?.isAnnotated === false && table instanceof AstExprTable && table.items.length === 0;
  }

  startingTypes(statement: StatementPlace | undefined, uri: string, value: AstExpr): readonly AstType[] | undefined {
    return this.typesOf({ value, uri, through: new Set() }, statement === undefined);
  }

  tableElsewhere(statement: StatementPlace | undefined, uri: string, value: AstExpr, keepsWords: boolean): AstType | undefined {
    return startingTable(this.sources, value, uri, { onlyAnnotated: statement === undefined, keepsWords });
  }

  valueWithWords(statement: StatementPlace | undefined, uri: string, value: AstExpr): AstExpr | undefined {
    return startingWords(this.sources, value, statement === undefined, { uri, at: value.location });
  }

  private typesOf(from: Start, isLater: boolean): readonly AstType[] | undefined {
    const start = this.startOfValue(from, isLater);
    if (!start) return undefined;
    const { value } = start;
    const { location } = value;
    if (value instanceof AstExprTypeAssertion) {
      const written = partsOf(value.annotation, this.aliasesIn(start.uri));
      const isKept = written !== undefined && start.through.size > 0 && (!isLater || isPlain(value.annotation));
      return (isKept ? this.typesOf({ ...start, value: value.expr }, isLater) : undefined) ?? written;
    }
    if (value instanceof AstExprConstantString) return [new AstTypeSingletonString(location, value.value)];
    if (value instanceof AstExprConstantBool) return [new AstTypeSingletonBool(location, value.value)];
    if (literalType(value) === "n") return [plainType("number", location)];
    const isJoined = value instanceof AstExprBinary && value.op === BinaryOp.Concat && [value.left, value.right].every((part) => this.typesOf({ ...start, value: part }, isLater)?.every(joins));
    return isJoined || value instanceof AstExprInterpString ? [plainType("string", location)] : undefined;
  }

  private startOfValue(from: Start, isLater: boolean): Start | undefined {
    const { value, through } = from;
    if (value instanceof AstExprGroup) return this.startOfValue({ ...from, value: value.expr }, isLater);
    const name = value instanceof AstExprGlobal ? value.name : value instanceof AstExprLocal && value.local.isConst && through.size > 0 ? value.local.name : undefined;
    if (name !== undefined) {
      const start = through.has(name) ? undefined : this.startOf(name);
      if (!start?.value) return undefined;
      const next = { uri: start.uri, through: new Set([...through, name]) };
      if (isLater && start.mayChange && start.annotation && !isPlain(start.annotation)) return { ...next, value: new AstExprTypeAssertion(value.location, start.value, start.annotation) };
      return this.startOfValue({ ...next, value: start.value }, isLater);
    }
    if (!(value instanceof AstExprIndexName)) return value instanceof AstExprLocal ? undefined : from;
    const holder = this.startOfValue({ ...from, value: value.expr }, isLater);
    if (!(holder?.value instanceof AstExprTable) || holder.value.items.some(({ kind, key }) => kind === TableItemKind.General && !(key instanceof AstExprConstantString))) return undefined;
    const held = holder.value.items.findLast(({ key }) => key instanceof AstExprConstantString && key.value === value.index);
    return held && this.startOfValue({ ...holder, value: held.value }, isLater);
  }

  private document(uri: string): FieldDocument | undefined {
    return this.documents.find((document) => document.uri === uri);
  }

  private aliasesIn(uri: string): Aliases {
    const document = this.document(uri);
    return document ? aliasesOf(document) : new Map();
  }

  private writtenFields(uri: string, name: string): readonly WrittenField[] {
    const document = this.document(uri);
    return (document && writtenFieldsOf(document).get(name)) ?? [];
  }

  private mentions(uri: string, name: string): ReturnType<WordSources["mentions"]> {
    const document = this.document(uri);
    return (document && mentionsOf(document).get(name)) ?? [];
  }

  linesOf(type: string, name: string): readonly string[] {
    return [...(this.lines.get(`${type}.${name}`) ?? [])].sort();
  }

  holdsValue(type: string, name: string, path: Path): boolean {
    if (this.statementsFor(type, name).length === 0) return false;
    const around = heldAt(this.recordOf(type, name), path.slice(0, -1));
    const held = isTable(around) ? around.fields.get(path.at(-1)!) : undefined;
    return held === "value" || (held !== undefined && (held.isKnown || held.inPlace));
  }

  private statementsFor(type: string, name: string): readonly Statement[] {
    this.statements ??= joined(this.documents, statementsOf, (statements) => [...statements.filter(({ isDefine }) => isDefine), ...statements.filter(({ isDefine }) => !isDefine)]);
    return this.statements.get(`${type}.${name}`) ?? [];
  }

  private laid(type: string, name: string, statements: readonly Statement[]): Held | undefined {
    const builtin = this.view.get(BUILTIN_VALUE, [type, name]);
    return statements.reduce<Held | undefined>(
      (held, statement) => laidOver(statement.replaces ? undefined : held, this.heldIn(statement)),
      builtin === undefined ? undefined : valueHeld(builtin),
    );
  }

  private recordOf(type: string, name: string): Held | undefined {
    const key = `${type}.${name}`;
    if (!this.records.has(key)) this.records.set(key, this.laid(type, name, this.statementsFor(type, name)));
    return this.records.get(key);
  }

  private statementsBeside(statement: StatementPlace | undefined, { type, name }: DefinedTarget): [before: readonly Statement[], after: readonly Statement[]] {
    if (!statement) return [[], []];
    const statements = this.statementsFor(type, name);
    const at = statements.findIndex(({ uri, from }) => uri === statement.uri && from === statement.from);
    return at < 0 ? [statements, []] : [statements.slice(0, at), statements.slice(at + 1)];
  }

  private heldBeside(statement: StatementPlace, target: DefinedTarget, path: Path, value: AstExpr): Path[] {
    const [earlier, later] = this.statementsBeside(statement, target);
    const given = this.tableOf(value, false);
    if (!isTable(given)) return this.isReplaced(statement, target, path) ? [[]] : [];
    const before = statement.replaces ? undefined : this.laid(target.type, target.name, earlier);
    const places = [
      ...placesBefore(before, path, given),
      ...later.flatMap((amending) => (amending.replaces ? [[]] : placesIn(heldAt(this.heldIn(amending), path)))),
    ];
    const own = new Set(this.isAnnotated(value) || !given.isKnown ? [] : placesIn(given).map((place) => place.join(NEXT_PART)));
    return places.filter((place) => place.length === 0 || !own.has(place.join(NEXT_PART)));
  }

  private heldIn({ fields, methods }: Statement): HeldTable {
    const held = this.fieldsOf(fields);
    for (const [name] of methods) held.fields.set(name!, "value");
    return { inPlace: true, ...held };
  }

  private blockOf({ fields, dropsKeys }: ConfigValue & { kind: "table" }): Held {
    const held = this.fieldsOf(fields);
    return listOr({ inPlace: true, ...held, isKnown: held.isKnown && !dropsKeys });
  }

  private fieldsOf(fields: readonly ConfigField[]): { isKnown: boolean; fields: Map<string, Held> } {
    const held = new Map<string, Held>();
    let isKnown = true;
    let next = 1;
    for (const field of fields) {
      if (field.kind === "pending") continue;
      if (field.kind === "item" && field.misread) {
        isKnown = false;
        continue;
      }
      const { value } = field;
      const given = value.kind === "table" ? this.blockOf(value) : this.tableOf(value.expr, true);
      setHeld(held, field.kind === "field" ? field.key : String(field.number ?? next++), given);
    }
    return { isKnown, fields: held };
  }

  private tableOf(value: AstExpr, inPlace: boolean, through: ReadonlySet<string> = new Set()): Held | undefined {
    const place = withoutBrackets(value);
    if (place instanceof AstExprConstantNil) return undefined;
    if (place instanceof AstExprTable) {
      const fields = new Map<string, Held>();
      let isKnown = true;
      let next = 1;
      for (const { kind, key, value: held } of place.items) {
        const name = kind === TableItemKind.List ? next++ : key instanceof AstExprConstantString ? key.value : key && constantNumber(key);
        if (name === undefined || name === null) isKnown = false;
        else setHeld(fields, String(name), this.tableOf(held, inPlace, through));
      }
      return listOr({ inPlace, isKnown, fields });
    }
    if (place instanceof AstExprFunction || literalType(place) !== undefined) return "value";
    if (place instanceof AstExprGlobal && !through.has(place.name)) {
      const start = this.startOf(place.name);
      if (start?.value) return this.tableOf(start.value, false, new Set([...through, place.name]));
    }
    if (place instanceof AstExprIndexName) {
      const holder = this.tableOf(place.expr, false, through);
      if (isTable(holder)) return heldAt(holder, [place.index]);
    }
    return UNKNOWN;
  }

  private startOf(name: string): StartingValue | undefined {
    this.starts ??= joined(this.documents, startsOf);
    const starts = this.starts.get(name);
    return starts?.length === 1 && !this.isOtherName(name) ? starts[0] : undefined;
  }

  private isAnnotated(value: AstExpr): boolean {
    if (isAsserted(value)) return true;
    const place = withoutBrackets(value);
    if (place instanceof AstExprIndexName) return this.isAnnotated(place.expr);
    return place instanceof AstExprGlobal && this.startOf(place.name)?.isAnnotated === true;
  }
}

type Keyed<T> = T & { key: string };

const statementsRead = new WeakMap<FieldDocument["tree"], readonly Keyed<Statement>[]>();

function statementsOf({ uri, tree, text, cache }: FieldDocument): readonly Keyed<Statement>[] {
  let found = statementsRead.get(tree);
  if (found) return found;
  const units = readDocumentUnits(tree, text, isLuauFile(uri), cache);
  const { defines } = getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, units, cache);
  found = defines.flatMap((define) => {
    if (!isStatement(define)) return [];
    const { target, isRefused, amends, replaces, fields, methods } = definitionReading(define, tree, text, cache);
    if (!target || isRefused) return [];
    return [{ key: `${target.type}.${target.name}`, uri, from: define.from, replaces, isDefine: !amends, fields, methods: methods.map(({ path }) => path) }];
  });
  statementsRead.set(tree, found);
  return found;
}

const aliasesRead = new WeakMap<FieldDocument["tree"], Aliases>();

function aliasesOf({ uri, tree, text, cache }: FieldDocument): Aliases {
  let found = aliasesRead.get(tree);
  if (found) return found;
  const { body } = readDocumentUnits(tree, text, isLuauFile(uri), cache).prelude.root;
  found = new Map(body.flatMap((stat): [string, AstType][] => (stat instanceof AstStatTypeAlias && stat.generics.length === 0 ? [[stat.name, stat.type]] : [])));
  aliasesRead.set(tree, found);
  return found;
}

const writtenFieldsRead = new WeakMap<FieldDocument["tree"], ReturnType<typeof writtenFieldsIn>>();

function writtenFieldsOf({ uri, tree, text, cache }: FieldDocument): ReturnType<typeof writtenFieldsIn> {
  let found = writtenFieldsRead.get(tree);
  if (!found) {
    const { prelude, definitionFunctions } = readDocumentUnits(tree, text, isLuauFile(uri), cache);
    found = writtenFieldsIn([prelude, ...definitionFunctions].map(({ root }) => root));
    writtenFieldsRead.set(tree, found);
  }
  return found;
}

const mentionsRead = new WeakMap<FieldDocument["tree"], ReturnType<typeof mentionsIn>>();

function mentionsOf({ uri, tree, text, cache }: FieldDocument): ReturnType<typeof mentionsIn> {
  let found = mentionsRead.get(tree);
  if (!found) mentionsRead.set(tree, (found = mentionsIn(readDocumentUnits(tree, text, isLuauFile(uri), cache).prelude.root)));
  return found;
}

const startsRead = new WeakMap<FieldDocument["tree"], readonly Keyed<StartingValue>[]>();

function startsOf({ uri, tree, text, cache }: FieldDocument): readonly Keyed<StartingValue>[] {
  let found = startsRead.get(tree);
  if (found) return found;
  found = readDocumentUnits(tree, text, isLuauFile(uri), cache).prelude.root.body.flatMap((stat): Keyed<StartingValue>[] => {
    if (stat instanceof AstStatStoreAssign) return stat.vars.map(({ name }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: stat.annotations[at] !== undefined || isAsserted(stat.values[at]), annotation: stat.annotations[at], mayChange: true }));
    if (stat instanceof AstStatLocal && stat.isConst) return stat.vars.map(({ name, annotation }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: annotation !== undefined || isAsserted(stat.values[at]), annotation, mayChange: false }));
    return [];
  });
  startsRead.set(tree, found);
  return found;
}

function joined<T>(documents: readonly FieldDocument[], read: (document: FieldDocument) => readonly Keyed<T>[], inOrder: (found: Keyed<T>[]) => Keyed<T>[] = (found) => found): Map<string, Keyed<T>[]> {
  const found = new Map<string, Keyed<T>[]>();
  for (const entry of inOrder(documents.flatMap(read))) {
    const entries = found.get(entry.key);
    if (entries) entries.push(entry);
    else found.set(entry.key, [entry]);
  }
  return found;
}

export const readHeldFields = (documents: readonly FieldDocument[], isOtherName: (name: string) => boolean, view: ProjectReadView): HeldFields =>
  new ProgramHeldFields(documents, isOtherName, view);
