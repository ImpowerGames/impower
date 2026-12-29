import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { constantNumber } from "../../lower/define/configDefineEval";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { isStatement } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import {
  AstExprConstantNil,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprLocal,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatLocal,
  AstTypeReference,
  TableItemKind,
  type AstExpr,
  type AstType,
} from "../../typecheck/luau/Ast";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_VALUE } from "../inputTables";
import { type ExpectedType, UNWRITABLE } from "../tables/definitionProperties";
import { literalType } from "./definitionAnnotationTypes";
import { runsFromOne, withoutBrackets } from "./definitionLists";
import { type DefinedTarget, definitionReading } from "./definitionReadings";
import type { FieldDocument } from "./storeFields";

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
  startingValue(statement: StatementPlace | undefined, value: AstExpr): AstExpr | undefined;
  linesOf(type: string, name: string): readonly string[];
  holdsValue(type: string, name: string, path: Path): boolean;
}

export const NOTHING_HELD: HeldFields = {
  placeOf: () => undefined,
  listPlaceOf: (_, { path }) => path,
  tablePlaceOf: (_, { path }) => [...path, TABLE_GIVEN],
  isReplaced: () => false,
  startsEmpty: () => false,
  startingValue: () => undefined,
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
  mayHoldMore: boolean;
}

interface HeldTable {
  inPlace: boolean;
  isKnown: boolean;
  fields: ReadonlyMap<string, Held>;
}

type Held = HeldTable | "value";

const UNKNOWN: HeldTable = { inPlace: false, isKnown: false, fields: new Map() };

const isAsserted = (value: AstExpr | undefined): boolean => value instanceof AstExprTypeAssertion || (value instanceof AstExprGroup && isAsserted(value.expr));

const PLAIN_TYPES: ReadonlySet<string> = new Set(["number", "string", "boolean"]);

const isPlain = (annotation: AstType | undefined): boolean => annotation === undefined || (annotation instanceof AstTypeReference && PLAIN_TYPES.has(annotation.name));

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
    return start?.uri === statement?.uri && !start?.isAnnotated && table instanceof AstExprTable && table.items.length === 0;
  }

  startingValue(statement: StatementPlace | undefined, value: AstExpr): AstExpr | undefined {
    return this.startOfValue(value, statement === undefined);
  }

  private startOfValue(value: AstExpr, isLater: boolean, through: ReadonlySet<string> = new Set()): AstExpr | undefined {
    if (isAsserted(value)) return undefined;
    const place = withoutBrackets(value);
    const name = place instanceof AstExprGlobal ? place.name : place instanceof AstExprLocal ? place.local.name : undefined;
    if (name !== undefined) {
      const start = through.has(name) ? undefined : this.startOf(name);
      if (!start?.value || (isLater && start.mayHoldMore)) return undefined;
      return this.startOfValue(start.value, isLater, new Set([...through, name]));
    }
    if (!(place instanceof AstExprIndexName)) return place;
    const holder = this.startOfValue(place.expr, isLater, through);
    if (!(holder instanceof AstExprTable) || holder.items.some(({ kind, key }) => kind === TableItemKind.General && !(key instanceof AstExprConstantString))) return undefined;
    const held = holder.items.findLast(({ key }) => key instanceof AstExprConstantString && key.value === place.index);
    return held && this.startOfValue(held.value, isLater, through);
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

const startsRead = new WeakMap<FieldDocument["tree"], readonly Keyed<StartingValue>[]>();

function startsOf({ uri, tree, text, cache }: FieldDocument): readonly Keyed<StartingValue>[] {
  let found = startsRead.get(tree);
  if (found) return found;
  found = readDocumentUnits(tree, text, isLuauFile(uri), cache).prelude.root.body.flatMap((stat): Keyed<StartingValue>[] => {
    if (stat instanceof AstStatStoreAssign) return stat.vars.map(({ name }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: stat.annotations[at] !== undefined || isAsserted(stat.values[at]), mayHoldMore: !isPlain(stat.annotations[at]) }));
    if (stat instanceof AstStatLocal && stat.isConst) return stat.vars.map(({ name, annotation }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: annotation !== undefined || isAsserted(stat.values[at]), mayHoldMore: false }));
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
