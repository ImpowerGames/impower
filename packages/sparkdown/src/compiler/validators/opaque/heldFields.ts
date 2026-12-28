import type { ConfigField } from "../../lower/define/configDefineReading";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { isStatement } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import {
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprTable,
  AstExprTypeAssertion,
  AstStatLocal,
  TableItemKind,
  type AstExpr,
} from "../../typecheck/luau/Ast";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_VALUE } from "../inputTables";
import { type ExpectedType, ownPlaces } from "../tables/definitionProperties";
import { literalType } from "./definitionAnnotationTypes";
import { type DefinedTarget, definitionReading } from "./definitionReadings";
import type { FieldDocument } from "./storeFields";

const HELD = "\u0001held";
const LIST_GIVEN = "\u0001list";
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
  isReplaced(statement: StatementPlace | undefined, target: DefinedTarget, path: Path): boolean;
  startsEmpty(statement: StatementPlace | undefined, value: AstExpr): boolean;
  linesOf(type: string, name: string): readonly string[];
}

export const NOTHING_HELD: HeldFields = { placeOf: () => undefined, listPlaceOf: (_, { path }) => path, isReplaced: () => false, startsEmpty: () => false, linesOf: () => [] };

interface Statement extends StatementPlace {
  isDefine: boolean;
  fields: readonly ConfigField[];
}

interface StartingValue {
  uri: string;
  value: AstExpr | undefined;
  isAnnotated: boolean;
}

interface HeldTable {
  inPlace: boolean;
  isKnown: boolean;
  isChecked: boolean;
  fields: ReadonlyMap<string, Held>;
}

type Held = HeldTable | "value";

const UNKNOWN: HeldTable = { inPlace: false, isKnown: false, isChecked: true, fields: new Map() };

const withoutBrackets = (value: AstExpr): AstExpr => (value instanceof AstExprGroup || value instanceof AstExprTypeAssertion ? withoutBrackets(value.expr) : value);

const isNil = (value: AstExpr): boolean => withoutBrackets(value) instanceof AstExprConstantNil;

const within = (key: string, places: readonly Path[]): Path[] => places.map((place) => [key, ...place]);

function keptApart(held: Held, isChecked: boolean): Held {
  if (held === "value") return held;
  const isCheckedHere = held.inPlace ? isChecked : held.isChecked;
  return { ...held, inPlace: false, isChecked: isCheckedHere, fields: new Map([...held.fields].map(([key, field]) => [key, keptApart(field, isCheckedHere)])) };
}

function laidOver(before: Held | undefined, given: Held): Held {
  if (given === "value" || before === undefined || before === "value") return given;
  const fields = new Map(before.fields);
  for (const [key, field] of given.fields) {
    const held = before.fields.get(key);
    fields.set(key, held === undefined && !before.inPlace ? keptApart(field, before.isChecked) : laidOver(held, field));
  }
  return { inPlace: before.inPlace, isKnown: before.isKnown && given.isKnown, isChecked: before.isChecked || (!given.inPlace && given.isChecked), fields };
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

function placesBefore(before: Held | undefined, path: Path, given: Held | undefined): Path[] {
  if (before === undefined || before === "value") return [];
  if (!before.isKnown) return [[]];
  const isAlone = !before.isChecked || (given !== undefined && given !== "value" && !given.isKnown);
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
  return { inPlace: true, isKnown: true, isChecked: true, fields: new Map(Object.entries(value).map(([key, field]) => [key, valueHeld(field)])) };
}

class ProgramHeldFields implements HeldFields {
  private readonly lines = new Map<string, Set<string>>();
  private statements: ReadonlyMap<string, readonly Statement[]> | undefined;
  private starts: ReadonlyMap<string, readonly StartingValue[]> | undefined;

  constructor(
    private readonly documents: readonly FieldDocument[],
    private readonly isOtherName: (name: string) => boolean,
    private readonly view: ProjectReadView,
  ) {}

  placeOf(statement: StatementPlace | undefined, target: DefinedTarget, path: Path, value: AstExpr, { path: place, inner }: ExpectedType): Path | undefined {
    const held = withoutBrackets(value) instanceof AstExprTable ? [[]] : statement && this.heldBeside(statement, target, path, value);
    if (!held || held.length === 0) return undefined;
    const written = [...new Set(held.map((at) => [...inner, ...at].join(NEXT_PART)))].sort();
    const text = written.includes("") ? "" : written.join(NEXT_HELD);
    this.addLine(target, `H${place.join(NEXT_PART)}${HELD_AT}${text}`);
    return [...place, `${HELD}${text}`];
  }

  listPlaceOf(target: DefinedTarget, { path, inner }: ExpectedType): Path {
    const inside = inner.join(NEXT_PART);
    this.addLine(target, `L${path.join(NEXT_PART)}${HELD_AT}${inside}`);
    return [...path, `${LIST_GIVEN}${inside}`];
  }

  private addLine({ type, name }: DefinedTarget, line: string): void {
    const key = `${type}.${name}`;
    this.lines.set(key, (this.lines.get(key) ?? new Set<string>()).add(line));
  }

  isReplaced(statement: StatementPlace | undefined, target: DefinedTarget, path: Path): boolean {
    const [, after] = this.statementsBeside(statement, target);
    return after.some((later) => later.replaces || heldAt(this.heldIn(later), path) !== undefined);
  }

  startsEmpty(statement: StatementPlace | undefined, value: AstExpr): boolean {
    const place = withoutBrackets(value);
    const start = statement && place instanceof AstExprGlobal ? this.startOf(place.name) : undefined;
    const table = start?.value && withoutBrackets(start.value);
    return start?.uri === statement?.uri && !start?.isAnnotated && table instanceof AstExprTable && table.items.length === 0;
  }

  linesOf(type: string, name: string): readonly string[] {
    return [...(this.lines.get(`${type}.${name}`) ?? [])].sort();
  }

  private statementsBeside(statement: StatementPlace | undefined, { type, name }: DefinedTarget): [before: readonly Statement[], after: readonly Statement[]] {
    if (!statement) return [[], []];
    this.statements ??= joined(this.documents, statementsOf, (statements) => [...statements.filter(({ isDefine }) => isDefine), ...statements.filter(({ isDefine }) => !isDefine)]);
    const statements = this.statements.get(`${type}.${name}`) ?? [];
    const at = statements.findIndex(({ uri, from }) => uri === statement.uri && from === statement.from);
    return at < 0 ? [statements, []] : [statements.slice(0, at), statements.slice(at + 1)];
  }

  private heldBeside(statement: StatementPlace, target: DefinedTarget, path: Path, value: AstExpr): Path[] {
    const { type, name } = target;
    const [earlier, later] = this.statementsBeside(statement, target);
    const given = this.tableOf(value, statement.uri, false);
    if (given === "value") return this.isReplaced(statement, target, path) ? [[]] : [];
    const builtin = this.view.get(BUILTIN_VALUE, [type, name]);
    const before = earlier.reduce<Held | undefined>(
      (held, amending) => laidOver(amending.replaces ? undefined : held, this.heldIn(amending)),
      builtin === undefined ? undefined : valueHeld(builtin),
    );
    const places = [
      ...(statement.replaces ? [] : placesBefore(before, path, given)),
      ...later.flatMap((amending) => (amending.replaces ? [[]] : placesIn(heldAt(this.heldIn(amending), path)))),
      ...ownPlaces(this.view, type, name, path),
    ];
    const own = new Set(this.isAnnotated(value) || !given.isKnown ? [] : placesIn(given).map((place) => place.join(NEXT_PART)));
    return places.filter((place) => place.length === 0 || !own.has(place.join(NEXT_PART)));
  }

  private heldIn({ fields, uri }: Statement): Held {
    return this.blockOf(fields, uri);
  }

  private blockOf(fields: readonly ConfigField[], uri: string): Held {
    if (fields.some((field) => field.kind === "item")) return "value";
    const held = new Map<string, Held>();
    for (const field of fields) {
      if (field.kind !== "field") continue;
      const { value } = field;
      if (value.kind === "table") held.set(field.key, this.blockOf(value.fields, uri));
      else if (!isNil(value.expr)) held.set(field.key, this.tableOf(value.expr, uri, true));
    }
    return { inPlace: true, isKnown: true, isChecked: true, fields: held };
  }

  private tableOf(value: AstExpr, uri: string, inPlace: boolean, isChecked = true, through: ReadonlySet<string> = new Set()): Held {
    const place = withoutBrackets(value);
    if (place instanceof AstExprTable) {
      const fields = new Map<string, Held>();
      let items = 0;
      let isKnown = true;
      for (const { kind, key, value: held } of place.items) {
        if (kind === TableItemKind.List || key instanceof AstExprConstantNumber) items += 1;
        else if (!(key instanceof AstExprConstantString)) isKnown = false;
        else if (!isNil(held)) fields.set(key.value, this.tableOf(held, uri, inPlace, isChecked, through));
      }
      return items > 0 && items === place.items.length ? "value" : { inPlace, isKnown, isChecked, fields };
    }
    if (place instanceof AstExprFunction || literalType(place) !== undefined) return "value";
    if (place instanceof AstExprGlobal && !through.has(place.name)) {
      const start = this.startOf(place.name);
      if (start?.value) return this.tableOf(start.value, start.uri, false, isChecked && start.uri === uri, new Set([...through, place.name]));
    }
    if (place instanceof AstExprIndexName) {
      const holder = this.tableOf(place.expr, uri, false, isChecked, through);
      const held = heldAt(holder, [place.index]);
      return held === undefined || holder === "value" ? UNKNOWN : held;
    }
    return UNKNOWN;
  }

  private startOf(name: string): StartingValue | undefined {
    this.starts ??= joined(this.documents, startsOf);
    const starts = this.starts.get(name);
    return starts?.length === 1 && !this.isOtherName(name) ? starts[0] : undefined;
  }

  private isAnnotated(value: AstExpr): boolean {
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
    const { target, isRefused, amends, replaces, fields } = definitionReading(define, tree, text, cache);
    if (!target || isRefused) return [];
    return [{ key: `${target.type}.${target.name}`, uri, from: define.from, replaces, isDefine: !amends, fields }];
  });
  statementsRead.set(tree, found);
  return found;
}

const startsRead = new WeakMap<FieldDocument["tree"], readonly Keyed<StartingValue>[]>();

function startsOf({ uri, tree, text, cache }: FieldDocument): readonly Keyed<StartingValue>[] {
  let found = startsRead.get(tree);
  if (found) return found;
  found = readDocumentUnits(tree, text, isLuauFile(uri), cache).prelude.root.body.flatMap((stat) => {
    if (stat instanceof AstStatStoreAssign) return stat.vars.map(({ name }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: stat.annotations[at] !== undefined || stat.values[at] instanceof AstExprTypeAssertion }));
    if (stat instanceof AstStatLocal && stat.isConst) return stat.vars.map(({ name, annotation }, at) => ({ key: name, uri, value: stat.values[at], isAnnotated: annotation !== undefined || stat.values[at] instanceof AstExprTypeAssertion }));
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
