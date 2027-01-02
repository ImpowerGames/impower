import type { SyntaxNode, Tree } from "@lezer/common";
import { encodeUnitAst } from "../../../analysis-backend/encodeUnitAst";
import { rangesMeet } from "../../diagnostics/compilerDiagnostics";
import { report, reportUpstream, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { isNil } from "../../lower/define/configDefineEval";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { timeValue } from "../../../display/storyParts";
import { typeNameNode } from "../../lower/luau/fileDeclarations";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { isStatement, statementHolding } from "../../syntax/cstTraversal";
import { luauKeyInPath } from "../../syntax/ruleNames";
import { globalsIn, typeNamesIn } from "../../typecheck/bridge/definitionShapes";
import { HIDDEN_LINES, readDocumentUnits, type LuauUnit, type TableGiven } from "../../typecheck/bridge/LuauDocumentChecker";
import { isInferredKind, kindsNamedIn } from "../../typecheck/bridge/inferredKinds";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { branchesOf, givesFunctionByLogic, mayGiveNil, withBranches, withSettledParts } from "../../typecheck/bridge/logicalValues";
import { findAll } from "../../typecheck/bridge/luauLexUtils";
import { messagePlace } from "../../typecheck/bridge/unitDiagnostics";
import {
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprSparkdownPicture,
  AstExprTable,
  AstExprTypeAssertion,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatFunction,
  AstStatLocal,
  AstTypeOptional,
  AstTypeReference,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTable,
  AstTypeTypeof,
  AstTypeUnion,
  AstTableAccess,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  visitAst,
  type AstExpr,
  type AstExprTableItem,
  type AstStat,
  type AstType,
} from "../../typecheck/luau/Ast";
import { Location, Position } from "../../typecheck/luau/Location";
import type { Range } from "../../types/diagnosticTypes";
import { SYNTH_TYPE } from "../../types/inspectionTypes";
import type { ProgramDefinitions } from "./undeclaredProperties";
import type { AssignedValueType } from "../tables/declarationExpectations";
import { type ExpectedType, isTime, ITEM, knownDefinitionProperties, type KnownWrittenNames, type NamedIn, OPEN_KEY } from "../tables/definitionProperties";
import { levelsAt, namesKey, takesAnyKey } from "../tables/heldDefinitions";
import { holdsNumber, literalType, type StoreValue } from "./definitionAnnotationTypes";
import { type DefinedTarget, definitionReading, type OpenAnnotation, type PlacedReading } from "./definitionReadings";
import { givesNil, isList, listGaps } from "./definitionLists";
import type { StatementPlace } from "./heldFields";
import listDiagnostics from "./definitionLists.diagnostics.ts";
import { numbersOutOfRange, outOfRangeReport, type Schemas } from "./definitionRanges";
import diagnostics from "./definitionValueTypes.diagnostics.ts";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { inOrder, statementsUnit } from "../../lint/statementsUnit";

const VALUE_TYPES = "\u0001value";
const NEXT_PART = "\u0002";
const NEXT_TYPE = "\u0001";
const WHOLE = "\u0001whole";
const HIDDEN = new Location(new Position(HIDDEN_LINES, 0), new Position(HIDDEN_LINES, 0));

export const SCALAR_NAMES: Readonly<Record<string, string>> = { n: "number", s: "string", b: "boolean", t: "StoryText" };

const SCALARS: ReadonlySet<string> = new Set(["number", "string", "boolean"]);

type Definitions = Pick<ProgramDefinitions, "isType" | "expectedType" | "ownerOf" | "assignedType" | "storeValue" | "view" | "held">;

function textOf(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup) return textOf(expr.expr);
  return expr instanceof AstExprConstantString ? expr.value : undefined;
}

const readsAsTime = (text: string): boolean => timeValue(text) !== undefined || text.includes("(");

const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;

const SCALAR_ANNOTATION = /^(?:[\s|?()]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:number|string|boolean|nil|true|false|StoryText)\b)+$/;

const BRACKETED = /^(\[\s*)(.*?)\s*\]$/;

const writtenType = (expected: string): string | undefined => (expected.startsWith("a") && !isInferredKind(expected) ? expected.slice(expected.indexOf(NEXT_PART) + 1) : undefined);

function fitsWords(expr: AstExpr, type: string): boolean {
  if (type.includes("\\") || !SCALAR_ANNOTATION.test(type)) return false;
  const words: readonly string[] = type.match(/"[^"]*"|'[^']*'|\w+/g) ?? [];
  const value = literalType(expr);
  if (value === "nil") return words.includes("nil") || type.replace(QUOTED, "").includes("?");
  const text = textOf(expr);
  return words.includes(SCALAR_NAMES[value ?? ""] ?? "") || (text !== undefined && words.some((word) => /^["']/.test(word) && word.slice(1, -1) === text));
}

const PROPERTY_NAMES = /\w+\s*(?=:)/g;

const TYPES_WITHOUT_WORDS: ReadonlySet<string> = new Set([...SCALARS, "nil", "any", "unknown"]);

const namesWithWords = (type: string): string[] => (type.replace(PROPERTY_NAMES, "").match(/\w+/g) ?? []).filter((name) => !TYPES_WITHOUT_WORDS.has(name));

function typesOf({ written, inner }: ExpectedType): readonly string[] {
  if (inner.length === 0) return written.split(NEXT_TYPE);
  return inner.length === 1 && written.startsWith("l") ? written.slice(1).split("") : [];
}

function isKnownToFit(expr: AstExpr, expected: ExpectedType, readsNumbers: boolean): boolean {
  const type = writtenType(expected.written);
  if (type !== undefined) return expected.inner.length === 0 && fitsWords(expr, type);
  const types = typesOf(expected);
  const written = literalType(expr);
  if (written === undefined) return false;
  if (written === "nil" || types.includes(written)) return true;
  if (written === "t") return types.includes("s");
  return written === "s" && (types.some((type) => type.startsWith("r")) || (readsNumbers && types.includes("n") && holdsNumber(expr)));
}

const isScalarType = (type: AstType): type is AstTypeReference => type instanceof AstTypeReference && SCALARS.has(type.name);

function isMistakenFor(expr: AstExpr, type: AstType): boolean {
  const written = SCALAR_NAMES[literalType(expr) ?? ""];
  return written !== undefined && isScalarType(type) && type.name !== written;
}

function takesNoTable(expected: ExpectedType): boolean {
  const type = writtenType(expected.written);
  if (type !== undefined) return expected.inner.length === 0 && SCALAR_ANNOTATION.test(type);
  const types = typesOf(expected);
  return types.length > 0 && types.every((type) => /^[nsbt?]$/.test(type));
}

const isListOfScalars = ({ written, inner }: ExpectedType): boolean => inner.length === 0 && /^l[nsbt?]+$/.test(written);

const hasOnlyNames = (fields: readonly ConfigField[]): boolean => fields.length > 0 && fields.every((field) => field.kind === "field" && Number.isNaN(Number(field.key)));

const takesText = (expected: ExpectedType): boolean => writtenType(expected.written) === undefined && typesOf(expected).includes("s");

const isWrittenElsewhere = ({ written }: ExpectedType, uri: string): boolean => written.startsWith("a") && !isInferredKind(written) && !written.startsWith(`a${uri}${NEXT_PART}`);

const BYTES = new TextDecoder("latin1");

const named = (expr: AstExpr, name: string): AstExpr => new AstExprIndexName(HIDDEN, expr, name, HIDDEN, HIDDEN.begin, ".");

const withoutNil = (expr: AstExpr): AstExpr => new AstExprGroup(HIDDEN, new AstExprBinary(HIDDEN, BinaryOp.Or, expr, valueOfType(HIDDEN, typeNamed("never"))));

const within = (expr: AstExpr, step: string): AstExpr => (step === ITEM ? new AstExprIndexExpr(HIDDEN, withoutNil(expr), new AstExprConstantNumber(HIDDEN, 1)) : named(expr, step));

interface TypedPlace extends ExpectedType {
  mapEntries?: ReadonlySet<number>;
  leavesOutNil?: boolean;
}

const stepsInside = ({ inner, mapEntries }: TypedPlace): string[] => inner.map((step, at) => (mapEntries?.has(at) ? ITEM : step));

function typeAt(type: string, expected: TypedPlace): AstType {
  const { declaredIn, path } = expected;
  if (expected.isBesideNames) return unionOf(typesOf(expected).map((code) => typeNamed(SCALAR_NAMES[code]!)));
  const place = [VALUE_TYPES, declaredIn, path.join(NEXT_PART)].reduce(named, new AstExprGlobal(HIDDEN, type));
  const inside = stepsInside(expected).reduce(within, place);
  return new AstTypeTypeof(HIDDEN, expected.leavesOutNil ? withoutNil(inside) : inside);
}

function kindTypeAt(type: string, expected: TypedPlace): AstTypeTypeof {
  const { declaredIn, path } = expected;
  const definition = declaredIn === KIND_DEFAULTS ? valueOfType(HIDDEN, typeNamed(type)) : named(new AstExprGlobal(HIDDEN, type), declaredIn);
  return new AstTypeTypeof(HIDDEN, [...path, ...stepsInside(expected)].reduce(within, definition));
}

const unionOf = ([type, ...others]: readonly AstType[]): AstType => (others.length > 0 ? new AstTypeUnion(HIDDEN, [type!, ...others]) : type!);

export const typeNamed = (name: string): AstTypeReference => new AstTypeReference(HIDDEN, undefined, name, undefined, HIDDEN);

export const valueOfType = (location: Location, type: AstType): AstExpr =>
  new AstExprTypeAssertion(location, new AstExprTypeAssertion(location, new AstExprConstantNil(location), typeNamed("any")), type);

const isTextType = (written: AstType): boolean => written instanceof AstTypeSingletonString || (written instanceof AstTypeReference && written.name === SCALAR_NAMES["s"]);

function valueOfTypes(location: Location, types: readonly AstType[]): AstExpr {
  const [type, ...others] = types;
  if (others.length > 0) return valueOfType(location, new AstTypeUnion(HIDDEN, [...types]));
  if (type instanceof AstTypeSingletonString) return new AstExprConstantString(location, type.value, QuoteStyle.QuotedSimple);
  return type instanceof AstTypeSingletonBool ? new AstExprConstantBool(location, type.value) : valueOfType(location, type!);
}

function tableShape(fields: readonly ConfigField[], location: Location): AstExprTable {
  const shapeOf = (value: ConfigValue): AstExpr => {
    if (value.kind === "table") return tableShape(value.fields, HIDDEN);
    return literalType(value.expr) ? value.expr : valueOfType(HIDDEN, typeNamed("any"));
  };
  const items = fields.flatMap((field): AstExprTableItem[] => {
    if (field.kind === "pending") return [];
    if (field.kind === "item") return [{ kind: TableItemKind.List, key: undefined, value: shapeOf(field.value) }];
    return [{ kind: TableItemKind.Record, key: new AstExprConstantString(HIDDEN, field.key, QuoteStyle.QuotedSimple), value: shapeOf(field.value) }];
  });
  return new AstExprTable(location, items);
}

function namedTableType(fields: readonly ConfigField[]): AstTypeTable {
  const typeOf = (value: ConfigValue): AstType => typeNamed((value.kind === "scalar" && SCALAR_NAMES[literalType(value.expr) ?? ""]) || "any");
  const props = fields.flatMap((field) => (field.kind === "field" ? [{ name: field.key, location: HIDDEN, type: typeOf(field.value), access: AstTableAccess.ReadWrite }] : []));
  return new AstTypeTable(HIDDEN, props);
}

const listOf = (resultType: AstType): AstTypeTable => new AstTypeTable(HIDDEN, [], { indexType: typeNamed("number"), resultType, location: HIDDEN, access: AstTableAccess.ReadWrite });

function listType(fields: readonly ConfigField[]): AstTypeTable {
  const names = new Set(fields.filter((field) => field.kind !== "pending" && !givesNil(field)).map((field) => (field.kind === "item" && field.value.kind === "scalar" && SCALAR_NAMES[literalType(field.value.expr) ?? ""]) || "any"));
  const types = names.has("any") ? [typeNamed("any")] : [...names].sort().map(typeNamed);
  return listOf(types.length === 1 ? types[0]! : new AstTypeUnion(HIDDEN, types));
}

function keysOf(fields: readonly ConfigField[], location: Location): AstExprTable {
  const any = valueOfType(HIDDEN, typeNamed("any"));
  const items = fields.flatMap((field): AstExprTableItem[] => {
    if (field.kind === "pending") return [];
    if (field.kind === "item") return [{ kind: TableItemKind.List, key: undefined, value: any }];
    return [{ kind: TableItemKind.Record, key: new AstExprConstantString(HIDDEN, field.key, QuoteStyle.QuotedSimple), value: any }];
  });
  return new AstExprTable(location, items);
}

interface WrittenPlace {
  type: AstType;
  places: readonly AstExpr[];
}

const endsOf = (expr: AstExpr): AstExpr[] => [expr, ...branchesOf(expr).flatMap(endsOf)];

function globalAt(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup) return globalAt(expr.expr);
  if (expr instanceof AstExprIndexName) return globalAt(expr.expr);
  if (expr instanceof AstExprSparkdownPicture) return globalAt(expr.base);
  return expr instanceof AstExprGlobal ? expr.name : undefined;
}

function tableGlobalAt(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup || expr instanceof AstExprIndexName) return tableGlobalAt(expr.expr);
  return expr instanceof AstExprIndexExpr && expr.index instanceof AstExprConstantString ? tableGlobalAt(expr.expr) : globalAt(expr);
}

export function globalsSetIn({ body }: AstStatBlock): Set<string> {
  const targets = body.flatMap((stat): AstExpr[] => (stat instanceof AstStatAssign ? stat.vars : stat instanceof AstStatFunction ? [stat.name] : []));
  return new Set(targets.flatMap((target) => (target instanceof AstExprGlobal ? [target.name] : [])));
}

function functionBodiesIn(root: AstStatBlock): Location[] {
  const bodies: Location[] = [];
  visitAst(root, {
    visit(node) {
      if (!(node instanceof AstExprFunction)) return true;
      bodies.push(node.body.location);
      return false;
    },
  });
  return bodies;
}

function typesNamedAround(define: SyntaxNode, text: string): ReadonlySet<string> {
  const holder = statementHolding(define);
  if (!holder || holder.from === define.from) return new Set();
  const declared = ["LuauDataTypeDeclaration", "LuauFunctionTypeDeclaration"].flatMap((rule) => findAll(holder, rule)).map((node) => typeNameNode(node as SyntaxNode));
  const generics = findAll(holder, "LuauGenericsDeclaration").flatMap((node) => findAll(node, "LuauTypeName"));
  return new Set([...declared, ...generics].flatMap((node) => (node ? [text.slice(node.from, node.to).trim()] : [])));
}

interface ValuePlaces {
  documentLine(line: number): number;
  locationOf(written: Pick<ConfigValue, "span">): Location;
}

type CheckedReading = Pick<PlacedReading, "fields" | "annotations" | "openAnnotations" | "amends" | "readsNumbers">;

export interface GivenProperties extends ValuePlaces {
  target: DefinedTarget;
  fields: readonly ConfigField[];
}

const movedUp = ({ begin, end }: Location, lines: number): Location => new Location(new Position(begin.line - lines, begin.column), new Position(end.line - lines, end.column));

const isInside = (outer: Location, { begin, end }: Location): boolean => outer.begin.lt(begin) && outer.end.gt(end);

const tableWith = (table: Location, values: readonly Location[]): TableGiven => ({ table, values: values.filter((value) => isInside(table, value)) });

interface CheckedValue {
  statement: AstStat;
  report: Reported | undefined;
}

export interface KindValue {
  range: Range;
  isFunction: boolean;
}

export interface DefinitionWarning {
  range: Range;
  report: Reported;
}

export interface CheckedDocument {
  uri: string;
  text: string;
  definitions: Definitions;
  errors: readonly Range[];
  ownGlobals: ReadonlySet<string>;
  kindValues: KindValue[];
  cache: LuauDocumentCache;
}

interface ValueSurroundings {
  isTopLevel: boolean;
  localTypes: ReadonlySet<string>;
  nilIsNoValue: boolean;
  statement?: StatementPlace;
}

class DefinitionValues {
  private readonly found: CheckedValue[] = [];
  private readonly tablesGiven: Location[] = [];
  private zeros: readonly boolean[] = [];
  private readonly textsGiven: { whole: Location; texts: readonly Location[] }[] = [];

  constructor(
    private readonly reading: CheckedReading,
    private readonly target: DefinedTarget,
    private readonly document: CheckedDocument,
    private readonly places: ValuePlaces,
    private readonly around: ValueSurroundings,
  ) {}

  unit(): LuauUnit[] {
    for (const { level, type } of this.reading.openAnnotations) {
      const path = [...level, OPEN_KEY];
      const expected = type && this.expected(path);
      if (expected && !this.isLocal(type)) this.typeFits(type, expected, path);
    }
    this.fields(this.reading, [], false);
    if (this.found.length === 0) return [];
    const found = inOrder(this.found.map((checked) => ({ ...checked, location: checked.statement.location })));
    const { line } = found[0]!.location.begin;
    const messages = new Map(found.flatMap(({ location, report }): [string, Reported][] => (report ? [[messagePlace({ ...location.begin, line: location.begin.line - line }), report]] : [])));
    const written = statementsUnit("definitionValue", found.map(({ statement }) => statement), []);
    const unit = { ...written, lines: written.lines.map((at) => this.places.documentLine(at)) };
    let encoded: string | undefined;
    const keyOf = () => [BYTES.decode(encodeUnitAst(unit.root, line)), ...[...messages].flatMap(([place, { code, message }]) => [place, code, message.value])].join(NEXT_TYPE);
    const functionBodies = functionBodiesIn(unit.root).map((body) => movedUp(body, line));
    const values = unit.root.body.map(({ location }) => movedUp(location, line));
    const tablesGiven = [
      ...this.tablesGiven.map((given) => tableWith(movedUp(given, line), values)),
      ...this.textsGiven.map(({ whole, texts }): TableGiven => ({ table: movedUp(whole, line), values: texts.map((text) => movedUp(text, line)) })),
    ];
    return [{
      ...unit,
      get key() {
        return (encoded ??= keyOf());
      },
      ...(messages.size > 0 && { messages }),
      ...(functionBodies.length > 0 && { functionBodies }),
      ...(tablesGiven.length > 0 && { tablesGiven }),
    }];
  }

  private fields(table: { fields: readonly ConfigField[]; dropsKeys?: true }, path: readonly string[], isInOpen: boolean, around?: WrittenPlace | "kind", isInList = false): void {
    const open = this.openAt(path);
    const makesList = isList(table);
    for (const field of table.fields) {
      if (field.kind === "pending" || (field.kind === "item" && field.misread)) continue;
      const key = field.kind === "field" ? field.key : ITEM;
      this.zeros = [...this.zeros.slice(0, path.length), field.kind === "field" ? key === ITEM : field.number === 0];
      const at = [...path, key];
      const value = listedKeyframes(this.target.type, at, field.value);
      if (field.kind === "field" && field.typeTo !== undefined) this.annotatedField(field, value, at);
      else {
        const isUnderMark = field.kind === "field" && open !== undefined;
        const held = isUnderMark ? open.type && !this.isLocal(open.type) && { type: open.type, places: [valueOfType(HIDDEN, open.type)] } : around && around !== "kind" && { type: around.type, places: this.placesWithin(around.places, path, key) };
        this.plainField(value, at, around === "kind" && !open?.type ? around : held || undefined, isInOpen || isUnderMark, isInList || (field.kind === "item" && makesList), field);
      }
    }
  }

  private annotatedField(field: ConfigField & { kind: "field" }, value: ConfigValue, path: readonly string[]): void {
    const type = this.reading.annotations.get(field)?.type;
    if (!type || this.isLocal(type)) return;
    const expected = this.expected(path);
    if (expected) this.annotation(field, type, expected, path);
    this.typedValue(value, path, type, [valueOfType(HIDDEN, type)]);
  }

  private isLocal(type: AstType): boolean {
    return this.readsLocals(type) || [...typeNamesIn(type)].some((name) => this.around.localTypes.has(name));
  }

  private readsLocals(node: AstExpr | AstType): boolean {
    return !this.around.isTopLevel && globalsIn(node).some(({ name }) => !this.document.definitions.isType(name));
  }

  private plainField(value: ConfigValue, path: readonly string[], held: WrittenPlace | "kind" | undefined, isOpen: boolean, isInList: boolean, field: ConfigField): void {
    const expected = this.expected(path);
    const isOfKind = held === "kind" || (isOpen && this.isNamedElsewhere(expected ? expected.namedIn : this.ownerOf(path), path));
    if (isOfKind) this.keepFromMark(value, field);
    if (value.kind === "table") {
      if (!this.table(value, expected, path, isInList)) this.fields(value, path, isOpen, isOfKind ? "kind" : held, isInList);
    } else if (!value.reported && expected) {
      if (expected.inner.length === 0 || !this.isMisnamed(field, path)) this.value(value.expr, expected, path);
    }
    else if (held && !isOfKind) this.typedValue(value, path, held.type, held.places);
  }

  private isMisnamed(field: ConfigField, path: readonly string[]): boolean {
    if (field.kind !== "field") return false;
    const levels = levelsAt(this.document.definitions.view, this.target.type, this.target.name, path.slice(0, -1), this.reading.amends);
    return levels.some(({ fixed }) => fixed) && !levels.some((level) => takesAnyKey(level) || namesKey(level, field));
  }

  private keepFromMark(value: ConfigValue, field?: ConfigField): void {
    const ends = value.kind === "scalar" ? endsOf(value.expr) : [{ location: this.places.locationOf(value) }];
    const location = field && this.keyLocation(field);
    this.document.kindValues.push(...[...ends, ...(location ? [{ location }] : [])].map((end) => ({ range: this.rangeOf(end.location), isFunction: end instanceof AstExprFunction })));
  }

  private ownerOf(path: readonly string[]): NamedIn | undefined {
    return this.document.definitions.ownerOf(this.target.type, this.target.name, path);
  }

  private withMapEntries(expected: TypedPlace, path: readonly string[]): readonly TypedPlace[] {
    const outside = path.length - expected.inner.length;
    const mapEntries = new Set(expected.inner.flatMap((step, at) => (this.isMapEntry(path.slice(0, outside + at), step) ? [at] : [])));
    return mapEntries.size > 0 ? [expected, { ...expected, mapEntries }] : [expected];
  }

  private isMapEntry(path: readonly string[], key: string): boolean {
    return key !== ITEM && this.knownMap(path)?.keys.includes(key) === false;
  }

  private placesWithin(places: readonly AstExpr[], path: readonly string[], key: string): AstExpr[] {
    const steps = this.isMapEntry(path, key) ? [key, ITEM] : [key];
    return places.flatMap((place) => steps.map((step) => within(place, step)));
  }

  private expected(path: readonly string[]): ExpectedType | undefined {
    const { type, name } = this.target;
    const expected = this.document.definitions.expectedType(type, name, path, this.zeros);
    if (expected && path.at(-1) !== OPEN_KEY && !this.isNamedElsewhere(expected.namedIn, path) && expected.path.at(-1) === OPEN_KEY && this.openAt(expected.path.slice(0, -1))) return undefined;
    const isOwn = expected?.declaredIn === name && expected.amended === this.reading.amends && !isWrittenElsewhere(expected, this.document.uri);
    return isOwn && this.declares(expected.path) && !this.isNamedElsewhere(expected.namedIn, path) ? undefined : expected;
  }

  private isNamedElsewhere(namedIn: NamedIn | undefined, path: readonly string[]): boolean {
    if (!namedIn) return false;
    return namedIn.name !== this.target.name || namedIn.amended !== this.reading.amends || (namedIn.amended && !this.declares(path));
  }

  private openAt(path: readonly string[]): OpenAnnotation | undefined {
    return this.reading.openAnnotations.find(({ level }) => level.join(NEXT_PART) === path.join(NEXT_PART));
  }

  private declares(path: readonly string[]): boolean {
    if (path.at(-1) === OPEN_KEY) return this.openAt(path.slice(0, -1)) !== undefined;
    if (this.target.name === KIND_DEFAULTS && !this.reading.amends) return true;
    let { fields } = this.reading;
    for (const depth of path.keys()) {
      const at = path.slice(0, depth + 1);
      const held = fields.filter((field) => (field.kind === "item" ? ITEM : field.key) === path[depth]);
      if (held.some((field) => field.kind !== "item" && field.declared)) return true;
      fields = held.flatMap((field) => {
        const value = field.kind === "pending" ? undefined : listedKeyframes(this.target.type, at, field.value);
        return value?.kind === "table" ? value.fields : [];
      });
    }
    return false;
  }

  private annotation(field: ConfigField & { kind: "field" }, type: AstType, expected: ExpectedType, path: readonly string[]): void {
    if (field.value.kind === "scalar" && isMistakenFor(field.value.expr, type) && isKnownToFit(field.value.expr, expected, this.reading.readsNumbers)) return;
    const { value } = field;
    const isUntyped = expected.written === "";
    if (isUntyped && value.kind === "table" && isList(value)) this.add(valueOfType(type.location, type), this.wholeType(expected));
    else if (isUntyped && value.kind === "scalar") this.add(valueOfType(type.location, type), this.typeGiven(value.expr, expected, path));
    else this.typeFits(type, expected, path);
  }

  private typedIn(expected: ExpectedType): string {
    const { type, name } = this.target;
    return this.document.definitions.view.entry(type, name) === undefined ? expected.declaredIn : name;
  }

  private wholeType(expected: ExpectedType): AstType {
    return typeAt(this.target.type, { ...expected, declaredIn: this.typedIn(expected), path: [...expected.path, WHOLE] });
  }

  private typeGiven(expr: AstExpr, expected: TypedPlace, path: readonly string[]): AstType {
    const isUntyped = expected.written === "";
    const mayTakeTable = isUntyped || (writtenType(expected.written) !== undefined && !takesNoTable(expected));
    if (!mayTakeTable || literalType(expr) !== undefined || this.storeValue(expr)?.type !== undefined) return typeAt(this.target.type, expected);
    const declaredIn = this.typedIn(expected);
    const held = this.document.definitions.held.placeOf(this.around.statement, this.target, path, expr, { ...expected, declaredIn });
    if (held) return typeAt(this.target.type, { ...expected, declaredIn, path: held });
    return isUntyped ? this.wholeType(expected) : typeAt(this.target.type, expected);
  }

  private typeFits(type: AstType, expected: ExpectedType, path: readonly string[]): void {
    this.check(valueOfType(type.location, type), expected, path);
  }

  private typedValue(value: ConfigValue, path: readonly string[], type: AstType, places: readonly AstExpr[]): void {
    if (value.kind === "table") {
      for (const field of value.fields) {
        if (field.kind === "pending" || (field.kind === "item" && field.misread)) continue;
        const key = field.kind === "field" ? field.key : ITEM;
        this.typedValue(field.value, [...path, key], type, this.placesWithin(places, path, key));
      }
      return;
    }
    if (value.reported || this.readsLocals(value.expr)) return;
    const { location } = value.expr;
    const written = this.textAt(location);
    const known = this.knownValue(value.expr) ?? (this.expected(path) && this.typeTakesWords(this.textAt(type.location)) ? this.valueWithWords(value.expr) : undefined);
    if (known) this.keepFromMark(value);
    const elsewhere = known ? undefined : this.typeOfValue(value.expr, path, written);
    const given = known ?? (elsewhere && valueOfType(location, typeNamed(elsewhere)));
    if (!given) return this.typedTable(value, path);
    for (const place of places) this.add(given, new AstTypeTypeof(HIDDEN, place));
  }

  private typedTable(value: ConfigValue & { kind: "scalar" }, path: readonly string[]): void {
    const { expr } = value;
    if (this.expected(path)) return;
    const own = this.typeWithWords(expr, path);
    if (own) this.keepFromMark(value);
    const table = own ?? this.tableElsewhere(expr, path);
    const expected = table && this.document.definitions.expectedType(this.target.type, this.target.name, path, this.zeros);
    if (expected) for (const place of this.withMapEntries(expected, path)) this.add(table, this.typeGiven(expr, place, path));
  }

  private value(expr: AstExpr, expected: ExpectedType, path: readonly string[]): void {
    const time = isTime(this.target.type, path) ? textOf(expr) : undefined;
    if (this.showsInherited(expr, expected, path)) return;
    const clears = this.clears(expr, expected, path);
    if (!clears && (time === undefined ? isKnownToFit(expr, expected, this.reading.readsNumbers) : readsAsTime(time))) return;
    if (givesFunctionByLogic(expr) || this.readsLocals(expr)) return;
    if (this.hasError(expr.location)) return;
    const written = this.textAt(expr.location);
    if (time !== undefined) {
      const key = path.at(-1)!;
      return this.add(expr, typeNamed("number"), report(diagnostics["text-as-time"], { property: key, time: "0.5" }));
    }
    if (expected.written === "" && this.isString(expr, path, written)) {
      const block = expected.path.reduce((name, key, depth) => name + (key === ITEM && !this.zeros[depth] ? "[1]" : luauKeyInPath(key)), this.target.type);
      return this.add(valueOfType(expr.location, typeNamed("string")), typeNamed("number"), reportUpstream("TypeMismatch", "warning", `Expected this to be '${block}', but got 'string'`));
    }
    this.valueFits(expr, expected, path, clears);
  }

  private valueFits(expr: AstExpr, expected: ExpectedType, path: readonly string[], clears: boolean): void {
    const written = this.textAt(expr.location);
    const given = this.withKnownValues(expr, path);
    const isLiteral = literalType(given) !== undefined;
    const elsewhere = this.typeOfValue(expr, path, written);
    const mayBeText = elsewhere ? elsewhere === SCALAR_NAMES["t"] : !isLiteral && (this.assigned(path, written)?.storyText ?? true);
    const annotation = writtenType(expected.written);
    const keepsWords = annotation !== undefined && !SCALARS.has(annotation);
    const isEmpty = !elsewhere && this.document.definitions.held.startsEmpty(this.around.statement, expr);
    const value = isEmpty ? new AstExprTable(expr.location, []) : elsewhere && given === expr ? valueOfType(expr.location, typeNamed(elsewhere)) : withSettledParts(given, keepsWords);
    const mayBeNil = !clears && (this.around.nilIsNoValue || annotation === undefined) && mayGiveNil(expr);
    const places = this.withMapEntries(expected, path);
    for (const place of places) this.add(value, this.typeTaking(this.typeGiven(expr, place, path), expected, mayBeText, mayBeNil));
    if (annotation === undefined || takesNoTable(expected)) return;
    for (const text of this.textsIn(expr)) for (const place of places) this.add(text, kindTypeAt(this.target.type, place));
  }

  private textsIn(expr: AstExpr): AstExpr[] {
    if (expr instanceof AstExprGroup) return this.textsIn(expr.expr);
    const text = this.textGiven(expr);
    if (!text && expr instanceof AstExprTable) return [];
    const branches = branchesOf(expr);
    const isOr = expr instanceof AstExprBinary && expr.op === BinaryOp.Or;
    const isAnd = expr instanceof AstExprBinary && expr.op === BinaryOp.And;
    const given = isAnd ? branches.slice(1) : isOr && this.startingTypes(branches[0]!)?.every(isTextType) ? branches.slice(0, 1) : branches;
    const texts = text ? [text] : given.flatMap((branch) => this.textsIn(branch));
    if (texts.length > 0) this.textsGiven.push({ whole: expr.location, texts: texts.map(({ location }) => location) });
    return texts;
  }

  private textGiven(expr: AstExpr): AstExpr | undefined {
    const types = this.startingTypes(expr)?.filter(isTextType) ?? [];
    return types.length > 0 ? valueOfTypes(expr.location, types) : undefined;
  }

  private withKnownValues(expr: AstExpr, path: readonly string[]): AstExpr {
    return branchesOf(expr).length > 0 ? withBranches(expr, (branch) => this.withKnownValues(branch, path)) : (this.knownValue(expr) ?? this.typeWithWords(expr, path) ?? this.tableElsewhere(expr, path) ?? expr);
  }

  private knownValue(expr: AstExpr): AstExpr | undefined {
    if (globalAt(expr) === undefined) return undefined;
    const types = this.startingTypes(expr);
    if (!types || types.every((type) => type instanceof AstTypeOptional)) return undefined;
    const value = valueOfTypes(expr.location, types);
    return this.reading.readsNumbers && holdsNumber(value) ? undefined : value;
  }

  private takesWords(path: readonly string[], target: DefinedTarget = this.target, asked = new Set<string>()): boolean {
    const { type, name } = target;
    const { expectedType, view } = this.document.definitions;
    const written = expectedType(type, name, path, target === this.target ? this.zeros : [])?.written;
    if (written === undefined) return false;
    if (isInferredKind(written)) return kindsNamedIn(written.slice(written.indexOf(NEXT_PART) + 1)).some((kind) => this.kindTakesWords(kind, asked));
    const annotation = writtenType(written);
    if (annotation !== undefined) return this.typeTakesWords(annotation, asked);
    return written === "" && this.keysAt(view, type, name, path).some((key) => this.takesWords([...path, key], target, asked));
  }

  private keysAt(view: Definitions["view"], type: string, name: string, path: readonly string[]): readonly string[] {
    return [ITEM, ...knownDefinitionProperties(view, type, name, path, true).properties.map(({ key }) => key)];
  }

  private typeTakesWords(written: string, asked = new Set<string>()): boolean {
    const { isType } = this.document.definitions;
    return /["']/.test(written) || namesWithWords(written).some((name) => !isType(name) || this.kindTakesWords(name, asked));
  }

  private kindTakesWords(kind: string, asked: Set<string>): boolean {
    if (asked.has(kind)) return false;
    asked.add(kind);
    return this.keysAt(this.document.definitions.view, kind, KIND_DEFAULTS, []).some((key) => this.takesWords([key], { type: kind, name: KIND_DEFAULTS }, asked));
  }

  private valueWithWords(expr: AstExpr): AstExpr | undefined {
    const global = tableGlobalAt(expr);
    const { held, isType } = this.document.definitions;
    return global === undefined || isType(global) ? undefined : held.valueWithWords(this.around.statement, this.document.uri, expr);
  }

  private typeWithWords(expr: AstExpr, path: readonly string[]): AstExpr | undefined {
    const value = this.takesWords(path) ? this.valueWithWords(expr) : undefined;
    return value && valueOfType(expr.location, new AstTypeTypeof(HIDDEN, value));
  }

  private tableElsewhere(expr: AstExpr, path: readonly string[]): AstExpr | undefined {
    const global = tableGlobalAt(expr);
    const { held, isType } = this.document.definitions;
    if (global === undefined || isType(global)) return undefined;
    const type = held.tableElsewhere(this.around.statement, this.document.uri, expr, this.takesWords(path));
    return type && valueOfType(expr.location, type);
  }

  private startingTypes(expr: AstExpr): readonly AstType[] | undefined {
    const { held, isType } = this.document.definitions;
    const global = globalAt(expr);
    return global !== undefined && isType(global) ? undefined : held.startingTypes(this.around.statement, this.document.uri, expr);
  }

  private typeTaking(place: AstType, expected: ExpectedType, mayBeText: boolean, mayBeNil: boolean): AstType {
    const isText = mayBeText && takesText(expected);
    const others = [...(isText ? [SCALAR_NAMES["t"]!] : []), ...(mayBeNil ? ["nil"] : [])];
    return others.length > 0 ? new AstTypeUnion(HIDDEN, [place, ...others.map(typeNamed)]) : place;
  }

  private clears(expr: AstExpr, { written }: ExpectedType, path: readonly string[]): boolean {
    const isOptional = writtenType(written) !== undefined || written.split(NEXT_TYPE).includes("?");
    return !this.around.nilIsNoValue && !isOptional && this.reading.amends && !path.includes(ITEM) && literalType(expr) === "nil";
  }

  private showsInherited(expr: AstExpr, { namedIn, declaredIn }: ExpectedType, path: readonly string[]): boolean {
    if (this.target.name === KIND_DEFAULTS || !isNil(expr) || path.includes(ITEM)) return false;
    const removesOnlyValue = this.reading.amends && (namedIn?.name ?? declaredIn) === this.target.name;
    return !removesOnlyValue;
  }

  private isString(expr: AstExpr, path: readonly string[], written: string): boolean {
    return literalType(expr) === "s" || this.storeValue(expr)?.type === "s" || this.assigned(path, written)?.typeOf === "string";
  }

  private storeValue(expr: AstExpr): StoreValue | undefined {
    return expr instanceof AstExprGlobal && !this.document.definitions.isType(expr.name) ? this.document.definitions.storeValue(expr.name) : undefined;
  }

  private hasError(location: Location): boolean {
    const range = this.rangeOf(location);
    return this.document.errors.some((error) => rangesMeet(error, range));
  }

  private rangeOf({ begin, end }: Location): Range {
    const placed = ({ line, column }: Position) => ({ line: this.places.documentLine(line), character: column });
    return { start: placed(begin), end: placed(end) };
  }

  private table(value: ConfigValue & { kind: "table" }, expected: ExpectedType | undefined, path: readonly string[], isInList: boolean): boolean {
    if (!expected) return false;
    const { fields } = value;
    if (expected.written === "" && isList(value) && this.hasNamedFields(path)) {
      const checksItems = this.hasItemsBesideNames(path);
      const given = checksItems ? listOf(typeNamed("any")) : listType(fields);
      if (!this.isReplaced(path)) this.add(valueOfType(this.places.locationOf(value), given), this.wholeType(expected));
      return !checksItems;
    }
    const isWrong = takesNoTable(expected) || (isListOfScalars(expected) && hasOnlyNames(fields));
    const isAnnotated = writtenType(expected.written) !== undefined;
    if (!isWrong && isAnnotated && this.knownMap(path)) this.keysGiven(fields, expected, path);
    if (!isWrong && isAnnotated && !isInList) {
      if (isList(value)) this.listGiven(this.places.locationOf(value), fields, expected, path);
      else this.tableGiven(this.places.locationOf(value), fields, expected);
    }
    const isRead = fields.every((field) => field.kind === "field" || (field.kind === "item" && !field.misread));
    if (!isWrong && !(isInList && isRead && isAnnotated)) return false;
    const location = this.places.locationOf(value);
    const shape = isListOfScalars(expected) ? valueOfType(location, namedTableType(fields)) : tableShape(fields, location);
    if (!isWrong) this.tablesGiven.push(location);
    this.check(isWrong ? shape : keysOf(fields, location), expected, path);
    return isWrong;
  }

  private knownMap(path: readonly string[]): KnownWrittenNames | undefined {
    const { type, name } = this.target;
    const { written } = knownDefinitionProperties(this.document.definitions.view, type, name, path, true);
    return written?.open && !written.listed && !written.unknown ? written : undefined;
  }

  private keysGiven(fields: readonly ConfigField[], expected: ExpectedType, path: readonly string[]): void {
    const { type, name } = this.target;
    const { properties } = knownDefinitionProperties(this.document.definitions.view, type, name, path, true);
    const isInMap = this.withMapEntries(expected, path).length > 1;
    const place: TypedPlace = { ...expected, leavesOutNil: isInMap };
    const declared = new Set(properties.flatMap(({ key, owner }) => (owner.name === undefined ? [] : [key])));
    for (const field of fields) {
      if (field.kind === "pending" || (field.kind === "item" && field.misread) || givesNil(field)) continue;
      if (field.kind === "field" && declared.has(field.key)) continue;
      const location = this.keyLocation(field) ?? this.places.locationOf(field.value);
      if (this.hasError(location)) continue;
      this.check(new AstExprTable(HIDDEN, [this.entryAt(field, location)]), place, path, location);
    }
  }

  private entryAt(field: Exclude<ConfigField, { kind: "pending" }>, location: Location): AstExprTableItem {
    const any = typeNamed("any");
    if (field.kind === "item" && !field.numberKey) return { kind: TableItemKind.List, key: undefined, value: valueOfType(location, any) };
    const key = field.kind === "item" ? field.numberKey!.expr : new AstExprConstantString(location, field.key, QuoteStyle.QuotedSimple);
    const isName = field.kind === "field" && this.textAt(location) === field.key;
    const isTyped = field.kind === "field" && field.typeTo !== undefined;
    const literal = !isTyped && field.value.kind === "scalar" && literalType(field.value.expr) !== undefined ? field.value.expr : undefined;
    return { kind: isName ? TableItemKind.Record : TableItemKind.General, key, value: literal ?? valueOfType(HIDDEN, any) };
  }

  private keyLocation(field: ConfigField): Location | undefined {
    if (field.kind === "item") return field.numberKey?.expr.location;
    const location = this.places.locationOf({ span: field.keySpan });
    const bracketed = BRACKETED.exec(this.textAt(location));
    if (!bracketed) return location;
    const { line, column } = location.begin;
    const from = column + bracketed[1]!.length;
    return new Location(new Position(line, from), new Position(line, from + bracketed[2]!.length));
  }

  private tableGiven(location: Location, fields: readonly ConfigField[], expected: ExpectedType): void {
    this.tablesGiven.push(location);
    this.check(tableShape(fields, location), { ...expected, path: this.document.definitions.held.tablePlaceOf(this.target, expected), inner: [] }, []);
  }

  private listGiven(location: Location, fields: readonly ConfigField[], expected: ExpectedType, path: readonly string[]): void {
    if (this.isReplaced(path)) return;
    const declaredIn = this.typedIn(expected);
    const place = this.document.definitions.held.listPlaceOf(this.target, { ...expected, declaredIn });
    this.check(valueOfType(location, listType(fields)), { ...expected, declaredIn, path: place, inner: [] }, []);
  }

  private isReplaced(path: readonly string[]): boolean {
    return this.document.definitions.held.isReplaced(this.around.statement, this.target, path);
  }

  private hasItemsBesideNames(path: readonly string[]): boolean {
    const { type, name } = this.target;
    const { open, hasItems } = knownDefinitionProperties(this.document.definitions.view, type, name, path, true);
    return !open && hasItems;
  }

  private hasNamedFields(path: readonly string[]): boolean {
    const { type, name } = this.target;
    return knownDefinitionProperties(this.document.definitions.view, type, name, path, true).properties.length > 0;
  }

  private typeOfValue(expr: AstExpr, path: readonly string[], written: string): string | undefined {
    return this.kindOfMissing(expr, path, written) ?? this.typeSetElsewhere(expr, path, written);
  }

  private kindOfMissing(value: AstExpr, path: readonly string[], written: string): string | undefined {
    const expr = value instanceof AstExprSparkdownPicture ? value.base : value;
    if (!(expr instanceof AstExprIndexName) || !(expr.expr instanceof AstExprGlobal)) return undefined;
    const kind = expr.expr.name;
    if (!this.document.definitions.isType(kind) || this.document.definitions.view.entry(kind, expr.index) !== undefined) return undefined;
    return this.assigned(path, written)?.typeOf === "object" ? kind : undefined;
  }

  private typeSetElsewhere(expr: AstExpr, path: readonly string[], written: string): string | undefined {
    const global = globalAt(expr);
    if (global === undefined || this.document.ownGlobals.has(global) || this.document.definitions.isType(global)) return undefined;
    const starting = this.storeValue(expr);
    if (this.around.statement === undefined && starting?.type !== "t" && this.startingTypes(expr)?.length !== 1) return undefined;
    if (starting?.type !== undefined || starting?.holdsNumber) return this.reading.readsNumbers && starting.holdsNumber ? "number" : SCALAR_NAMES[starting.type ?? ""];
    const assigned = this.assigned(path, written);
    if (!assigned || !SCALARS.has(assigned.typeOf)) return undefined;
    return this.reading.readsNumbers && assigned.holdsNumber ? "number" : assigned.typeOf;
  }

  private assigned(path: readonly string[], written: string): AssignedValueType | undefined {
    return this.document.definitions.assignedType(this.target.type, this.target.name, path.join("."), written);
  }

  private textAt(location: Location): string {
    const { starts } = this.document.cache.lineIndex(this.document.text);
    const { start, end } = this.rangeOf(location);
    return this.document.text.slice(starts[start.line]! + start.character, starts[end.line]! + end.character);
  }

  private check(value: AstExpr, expected: TypedPlace, path: readonly string[], location = value.location): void {
    for (const place of this.withMapEntries(expected, path)) this.add(value, typeAt(this.target.type, place), undefined, location);
  }

  private add(value: AstExpr, type: AstType, report?: Reported, location = value.location): void {
    const local = new AstLocal("_", new Location(location.begin, location.begin), undefined, 0, 0, type);
    this.found.push({ statement: new AstStatLocal(location, [local], [value], undefined), report });
  }
}

function placesOf({ movedBy: { offset, lines } }: PlacedReading, { text, cache }: CheckedDocument): ValuePlaces {
  const index = cache.lineIndex(text);
  const positionOf = (at: number) => {
    const { line, column } = index.position(at + offset);
    return new Position(line - lines, column);
  };
  return {
    documentLine: (line) => line + lines,
    locationOf: ({ span }) => new Location(positionOf(span.from), positionOf(span.to)),
  };
}

export function givenValuesUnits({ target, fields, ...places }: GivenProperties, document: CheckedDocument): LuauUnit[] {
  const reading: CheckedReading = { fields, annotations: new Map(), openAnnotations: [], amends: true, readsNumbers: false };
  return new DefinitionValues(reading, target, document, places, { isTopLevel: true, localTypes: new Set(), nilIsNoValue: true }).unit().map((unit) => Object.assign(unit, { isGivenToNew: true as const }));
}

function warningsIn(reading: PlacedReading, target: DefinedTarget, { text, errors, cache, definitions }: CheckedDocument, schemas: Schemas): DefinitionWarning[] {
  const { offset } = reading.movedBy;
  const positionOf = (at: number) => {
    const { line, column } = cache.lineIndex(text).position(at + offset);
    return { line, character: column };
  };
  const warning = ({ from, to }: { from: number; to: number }, report: Reported): DefinitionWarning[] => {
    const range = { start: positionOf(from), end: positionOf(to) };
    return errors.some((error) => rangesMeet(error, range)) ? [] : [{ range, report }];
  };
  const outOfRange = numbersOutOfRange(reading.fields, target, schemas).flatMap((found) => {
    const { field } = found;
    const type = reading.annotations.get(field)?.type;
    if (type && field.value.kind === "scalar" && isMistakenFor(field.value.expr, type)) return [];
    return warning(field.value.span, outOfRangeReport(found));
  });
  const gaps = listGaps(reading.fields, target, definitions.view).flatMap(({ line, numberKey }) => warning(numberKey?.span ?? line, report(listDiagnostics["list-gap"])));
  return [...outOfRange, ...gaps];
}

export function readDefinitionValues(
  uri: string,
  tree: Tree,
  text: string,
  definitions: Definitions,
  errors: readonly Range[],
  cache: LuauDocumentCache = new LuauDocumentCache(),
  schemas?: Schemas,
): { units: LuauUnit[]; kindValues: readonly KindValue[]; warnings: readonly DefinitionWarning[] } {
  const units = readDocumentUnits(tree, text, false, cache);
  const { defines } = getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, units, cache);
  const kindValues: KindValue[] = [];
  const warnings: DefinitionWarning[] = [];
  const document = { uri, text, definitions, errors, ownGlobals: globalsSetIn(units.prelude.root), kindValues, cache };
  const found = defines.flatMap((define) => {
    const reading = definitionReading(define, tree, text, cache);
    const { target, isRefused } = reading;
    if (!target || isRefused || !definitions.isType(target.type)) return [];
    warnings.push(...warningsIn(reading, target, document, schemas));
    if (target.type === SYNTH_TYPE && errors.some(({ start }) => start.line === reading.line + reading.movedBy.lines)) return [];
    const around = { isTopLevel: isStatement(define), localTypes: typesNamedAround(define, text), nilIsNoValue: false, statement: { uri, from: define.from, replaces: reading.replaces } };
    return new DefinitionValues(reading, target, document, placesOf(reading, document), around).unit();
  });
  return { units: found, kindValues, warnings };
}
