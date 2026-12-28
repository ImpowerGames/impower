import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { isStatement } from "../../syntax/cstTraversal";
import { isLuauFile } from "../../syntax/parser";
import { readDocumentUnits } from "../../typecheck/bridge/LuauDocumentChecker";
import { AstExprConstantNil, AstExprGroup, AstExprTable, AstExprTypeAssertion, type AstExpr } from "../../typecheck/luau/Ast";
import type { ProjectReadView } from "../contracts";
import { BUILTIN_VALUE } from "../inputTables";
import { type ExpectedType, ownPlaces, valuesAt } from "../tables/definitionProperties";
import { literalType } from "./definitionAnnotationTypes";
import { type DefinedTarget, definitionReading } from "./definitionReadings";
import type { FieldDocument, StoreFields, StoreLevel } from "./storeFields";

const HELD = "\u0001held";
const LIST_GIVEN = "\u0001list";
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
  linesOf(type: string, name: string): readonly string[];
}

export const NOTHING_HELD: HeldFields = { placeOf: () => undefined, listPlaceOf: (_, { path }) => path, isReplaced: () => false, linesOf: () => [] };

interface Statement extends StatementPlace {
  isDefine: boolean;
  fields: readonly ConfigField[];
}

type Written = { kind: "block"; fields: readonly ConfigField[] } | { kind: "given"; value: AstExpr; inside: Path } | { kind: "other" };

const isTableWritten = (value: AstExpr): boolean =>
  value instanceof AstExprGroup || value instanceof AstExprTypeAssertion ? isTableWritten(value.expr) : value instanceof AstExprTable;

export const isListWritten = (fields: readonly ConfigField[]): boolean => fields.some((field) => field.kind === "item");

const writtenValue = (value: ConfigValue): Written => {
  if (value.kind === "table") return isListWritten(value.fields) ? { kind: "other" } : { kind: "block", fields: value.fields };
  return literalType(value.expr) === undefined ? { kind: "given", value: value.expr, inside: [] } : { kind: "other" };
};

function writtenAt(fields: readonly ConfigField[], path: Path): Written | undefined {
  let written: Written = { kind: "block", fields };
  for (const [depth, key] of path.entries()) {
    if (written.kind === "given") return { ...written, inside: path.slice(depth) };
    if (written.kind === "other") return written;
    const field = written.fields.findLast((field) => field.kind === "field" && field.key === key);
    if (field?.kind !== "field") return undefined;
    written = writtenValue(field.value);
  }
  return written;
}

const isList = (level: StoreLevel | undefined): boolean => level !== undefined && level.isList && level.fields.size === 0;

const placesIn = (level: StoreLevel | undefined): Path[] =>
  level && !level.isList && !level.takesAnyName && level.fields.size > 0 ? [...level.fields].flatMap(([key, inner]) => placesIn(inner).map((path) => [key, ...path])) : [[]];

class ProgramHeldFields implements HeldFields {
  private readonly lines = new Map<string, Set<string>>();
  private statements: ReadonlyMap<string, readonly Statement[]> | undefined;

  constructor(
    private readonly documents: readonly FieldDocument[],
    private readonly stores: Pick<StoreFields, "levelOf">,
    private readonly view: ProjectReadView,
  ) {}

  placeOf(statement: StatementPlace | undefined, target: DefinedTarget, path: Path, value: AstExpr, { path: place, inner }: ExpectedType): Path | undefined {
    const held = isTableWritten(value) ? [[]] : statement && this.heldBeside(statement, target, path, value);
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
    return after.some(({ replaces, fields }) => replaces || writtenAt(fields, path) !== undefined);
  }

  linesOf(type: string, name: string): readonly string[] {
    return [...(this.lines.get(`${type}.${name}`) ?? [])].sort();
  }

  private statementsBeside(statement: StatementPlace | undefined, { type, name }: DefinedTarget): [before: readonly Statement[], after: readonly Statement[]] {
    if (!statement) return [[], []];
    this.statements ??= statementsIn(this.documents);
    const statements = this.statements.get(`${type}.${name}`) ?? [];
    const at = statements.findIndex(({ uri, from }) => uri === statement.uri && from === statement.from);
    return at < 0 ? [statements, []] : [statements.slice(0, at), statements.slice(at + 1)];
  }

  private heldBeside(statement: StatementPlace, target: DefinedTarget, path: Path, value: AstExpr): Path[] {
    const { type, name } = target;
    const [before, later] = this.statementsBeside(statement, target);
    const given = this.stores.levelOf(value);
    if (isList(given?.level)) return this.isReplaced(statement, target, path) ? [[]] : [];
    if (!statement.replaces && this.holdsBefore(before, type, name, path)) return [[]];
    const after = this.placesAfter(later, path);
    const own = new Set(given && !given.isAnnotated ? placesIn(given.level).map((place) => place.join(NEXT_PART)) : []);
    return [...ownPlaces(this.view, type, name, path), ...after].filter((place) => place.length === 0 || !own.has(place.join(NEXT_PART)));
  }

  private holdsBefore(statements: readonly Statement[], type: string, name: string, path: Path): boolean {
    const isBuiltin = valuesAt(this.view.get(BUILTIN_VALUE, [type, name]), path).some((value) => typeof value === "object" && !Array.isArray(value));
    let holds = isBuiltin;
    for (const { replaces, fields } of statements) {
      const written = writtenAt(fields, path);
      if (written) holds = written.kind === "block" || (written.kind === "given" && !isList(this.levelAt(written.value, written.inside)));
      else if (replaces) holds = false;
    }
    return holds;
  }

  private placesAfter(statements: readonly Statement[], path: Path): Path[] {
    return statements.flatMap(({ replaces, fields }): Path[] => {
      if (replaces) return [[]];
      const written = writtenAt(fields, path);
      return written ? this.placesOf(written) : [];
    });
  }

  private placesOf(written: Written): Path[] {
    if (written.kind === "other") return [[]];
    if (written.kind === "given") return placesIn(this.levelAt(written.value, written.inside));
    return written.fields.flatMap((field) => {
      if (field.kind !== "field" || (field.value.kind === "scalar" && field.value.expr instanceof AstExprConstantNil)) return [];
      return this.placesOf(writtenValue(field.value)).map((path) => [field.key, ...path]);
    });
  }

  private levelAt(value: AstExpr, inside: Path): StoreLevel | undefined {
    return inside.reduce<StoreLevel | undefined>((level, key) => level?.fields.get(key), this.stores.levelOf(value)?.level);
  }
}

const statementsRead = new WeakMap<FieldDocument["tree"], readonly (Statement & { key: string })[]>();

function statementsOf({ uri, tree, text, cache }: FieldDocument): readonly (Statement & { key: string })[] {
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

function statementsIn(documents: readonly FieldDocument[]): Map<string, Statement[]> {
  const found = new Map<string, Statement[]>();
  const written = documents.flatMap(statementsOf);
  for (const statement of [...written.filter(({ isDefine }) => isDefine), ...written.filter(({ isDefine }) => !isDefine)]) {
    const statements = found.get(statement.key);
    if (statements) statements.push(statement);
    else found.set(statement.key, [statement]);
  }
  return found;
}

export const readHeldFields = (documents: readonly FieldDocument[], stores: Pick<StoreFields, "levelOf">, view: ProjectReadView): HeldFields =>
  new ProgramHeldFields(documents, stores, view);
