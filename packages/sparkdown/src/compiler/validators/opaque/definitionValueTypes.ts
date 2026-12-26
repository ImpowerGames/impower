import type { SyntaxNode, Tree } from "@lezer/common";
import { rangesMeet } from "../../diagnostics/compilerDiagnostics";
import { takesTimeMessage, wantsBlockMessage } from "../../diagnostics/messageFormatting";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { listedKeyframes } from "../../lower/define/definitionShape";
import { timeValue } from "../../../display/storyParts";
import { amendRejection } from "../../syntax/amendHeaders";
import { amendModeOf, KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { isStatement } from "../../syntax/cstTraversal";
import { configDefineBodyKind } from "../../syntax/defineSyntax";
import { globalsIn } from "../../typecheck/bridge/definitionShapes";
import { HIDDEN_LINES, readDocumentUnits, type LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import { messagePlace } from "../../typecheck/bridge/unitDiagnostics";
import {
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprTable,
  AstExprTypeAssertion,
  AstLocal,
  AstStatAssign,
  AstStatBlock,
  AstStatFunction,
  AstStatLocal,
  AstTypeReference,
  AstTypeTypeof,
  AstTypeUnion,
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
import { type ExpectedType, isTime, ITEM, OPEN_KEY } from "../tables/definitionProperties";
import { type DefinedTarget, definedTarget, literalType } from "./definitionAnnotationTypes";
import { definitionReading, type PlacedReading } from "./definitionReadings";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { inOrder, statementsUnit } from "../../lint/statementsUnit";

const VALUE_TYPES = "\u0001value";
const NEXT_PART = "\u0002";
const NEXT_TYPE = "\u0001";
const HIDDEN = new Location(new Position(HIDDEN_LINES, 0), new Position(HIDDEN_LINES, 0));

const SCALAR_NAMES: Readonly<Record<string, string>> = { n: "number", s: "string", b: "boolean", t: "StoryText" };

const SCALARS: ReadonlySet<string> = new Set(["number", "string", "boolean"]);

type Definitions = Pick<ProgramDefinitions, "isType" | "expectedType" | "assignedType" | "view">;

const holdsNumber = (expr: AstExpr): boolean =>
  expr instanceof AstExprConstantString && expr.value.trim() !== "" && Number.isFinite(Number(expr.value));

function textOf(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGroup) return textOf(expr.expr);
  return expr instanceof AstExprConstantString ? expr.value : undefined;
}

const readsAsTime = (text: string): boolean => timeValue(text) !== undefined || text.includes("(");

const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;

const SCALAR_ANNOTATION = /^(?:[\s|?()]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:number|string|boolean|nil|true|false|StoryText)\b)+$/;

const writtenType = (expected: string): string | undefined => (expected.startsWith("a") ? expected.slice(expected.indexOf(NEXT_PART) + 1) : undefined);

function fitsWords(expr: AstExpr, type: string): boolean {
  if (type.includes("\\") || !SCALAR_ANNOTATION.test(type)) return false;
  const words: readonly string[] = type.match(/"[^"]*"|'[^']*'|\w+/g) ?? [];
  const value = literalType(expr);
  if (value === "nil") return words.includes("nil") || type.replace(QUOTED, "").includes("?");
  const text = textOf(expr);
  return words.includes(SCALAR_NAMES[value ?? ""] ?? "") || (text !== undefined && words.some((word) => /^["']/.test(word) && word.slice(1, -1) === text));
}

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

const takesText = (expected: ExpectedType): boolean => writtenType(expected.written) === undefined && typesOf(expected).includes("s");

const isWrittenElsewhere = ({ written }: ExpectedType, uri: string): boolean => written.startsWith("a") && !written.startsWith(`a${uri}${NEXT_PART}`);

const pathText = ({ declaredIn, path, inner }: ExpectedType): string => [declaredIn, ...path, "", ...inner].join(NEXT_PART);

function typeAt(type: string, { declaredIn, path, inner }: ExpectedType): AstTypeTypeof {
  const at = HIDDEN.begin;
  const named = (expr: AstExpr, name: string): AstExpr => new AstExprIndexName(HIDDEN, expr, name, HIDDEN, at, ".");
  const place = [VALUE_TYPES, declaredIn, path.join(NEXT_PART)].reduce(named, new AstExprGlobal(HIDDEN, type));
  const inside = inner.reduce((expr, step) => (step === ITEM ? new AstExprIndexExpr(HIDDEN, expr, new AstExprConstantNumber(HIDDEN, 1)) : named(expr, step)), place);
  return new AstTypeTypeof(HIDDEN, inside);
}

const typeNamed = (name: string): AstTypeReference => new AstTypeReference(HIDDEN, undefined, name, undefined, HIDDEN);

const valueOfType = (location: Location, type: AstType): AstExpr =>
  new AstExprTypeAssertion(location, new AstExprTypeAssertion(location, new AstExprConstantNil(location), typeNamed("any")), type);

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

function keysOf(fields: readonly ConfigField[], location: Location): AstExprTable {
  const any = valueOfType(HIDDEN, typeNamed("any"));
  const items = fields.flatMap((field): AstExprTableItem[] => {
    if (field.kind === "pending") return [];
    if (field.kind === "item") return [{ kind: TableItemKind.List, key: undefined, value: any }];
    return [{ kind: TableItemKind.Record, key: new AstExprConstantString(HIDDEN, field.key, QuoteStyle.QuotedSimple), value: any }];
  });
  return new AstExprTable(location, items);
}

function globalAt(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprIndexName) return globalAt(expr.expr);
  return expr instanceof AstExprGlobal ? expr.name : undefined;
}

function globalsSetIn({ body }: AstStatBlock): Set<string> {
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

const movedUp = ({ begin, end }: Location, lines: number): Location => new Location(new Position(begin.line - lines, begin.column), new Position(end.line - lines, end.column));

interface CheckedValue {
  statement: AstStat;
  key: string;
  message: string | undefined;
}

interface CheckedDocument {
  uri: string;
  text: string;
  definitions: Definitions;
  errors: readonly Range[];
  ownGlobals: ReadonlySet<string>;
  cache: LuauDocumentCache;
}

class DefinitionValues {
  private readonly found: CheckedValue[] = [];
  private readonly readsNumbers: boolean;
  private readonly amends: boolean;
  private readonly isTopLevel: boolean;

  constructor(
    private readonly reading: PlacedReading,
    define: SyntaxNode,
    private readonly target: DefinedTarget,
    private readonly document: CheckedDocument,
  ) {
    const read = (from: number, to: number) => document.text.slice(from, to);
    this.readsNumbers = configDefineBodyKind(define, read) !== null;
    this.amends = amendModeOf(define, read) !== undefined;
    this.isTopLevel = isStatement(define);
  }

  unit(): LuauUnit[] {
    if (this.isRefusedSynth()) return [];
    for (const { level, type } of this.reading.openAnnotations) {
      const expected = type && this.expected([...level, OPEN_KEY]);
      if (expected) this.typeFits(type, expected);
    }
    this.fields(this.reading.fields, []);
    if (this.found.length === 0) return [];
    const found = inOrder(this.found.map((checked) => ({ ...checked, location: checked.statement.location })));
    const { line } = found[0]!.location.begin;
    const keys = found.map(({ location, key }) => `${location.begin.line - line}:${location.begin.column} ${key}`);
    const messages = new Map(found.flatMap(({ location, message }): [string, string][] => (message ? [[messagePlace({ ...location.begin, line: location.begin.line - line }), message]] : [])));
    const unit = statementsUnit("definitionValue", found.map(({ statement }) => statement), [this.target.type, ...keys], this.reading.movedBy.lines);
    const functionBodies = functionBodiesIn(unit.root).map((body) => movedUp(body, line));
    return [{ ...unit, ...(messages.size > 0 && { messages }), ...(functionBodies.length > 0 && { functionBodies }) }];
  }

  private isRefusedSynth(): boolean {
    const header = this.reading.line + this.reading.movedBy.lines;
    return this.target.type === SYNTH_TYPE && this.document.errors.some(({ start }) => start.line === header);
  }

  private fields(fields: readonly ConfigField[], path: readonly string[]): void {
    for (const field of fields) {
      if (field.kind === "pending" || (field.kind === "item" && field.misread)) continue;
      const at = [...path, field.kind === "field" ? field.key : ITEM];
      const value = listedKeyframes(this.target.type, at, field.value);
      const isAnnotated = field.kind === "field" && field.typeTo !== undefined;
      const expected = value.kind === "scalar" || isAnnotated ? this.expected(at) : undefined;
      if (isAnnotated && field.kind === "field") {
        if (expected) this.annotation(field, expected);
        if (value.kind === "scalar" && !value.reported) this.typedValue(field, value.expr, at);
      } else if (value.kind === "scalar" && !value.reported && expected) {
        this.value(value.expr, expected, at);
      }
      if (value.kind === "table") {
        const isRefused = !isAnnotated && this.table(value, this.expected(at), at.includes(ITEM));
        if (!isRefused) this.fields(value.fields, at);
      }
    }
  }

  private expected(path: readonly string[]): ExpectedType | undefined {
    const { type, name } = this.target;
    const expected = this.document.definitions.expectedType(type, name, path);
    const isOwn = expected?.declaredIn === name && expected.amended === this.amends && !isWrittenElsewhere(expected, this.document.uri);
    return isOwn && this.declares(expected.path) ? undefined : expected;
  }

  private declares(path: readonly string[]): boolean {
    if (path.at(-1) === OPEN_KEY) return this.reading.openAnnotations.some(({ level }) => level.join(NEXT_PART) === path.slice(0, -1).join(NEXT_PART));
    if (this.target.name === KIND_DEFAULTS && !this.amends) return true;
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

  private annotation(field: ConfigField & { kind: "field" }, expected: ExpectedType): void {
    const type = this.reading.annotations.get(field)?.type;
    if (!type || (field.value.kind === "scalar" && isMistakenFor(field.value.expr, type) && isKnownToFit(field.value.expr, expected, this.readsNumbers))) return;
    this.typeFits(type, expected);
  }

  private typeFits(type: AstType, expected: ExpectedType): void {
    this.check(valueOfType(type.location, type), expected, `type ${this.textAt(type.location)}`);
  }

  private typedValue(field: ConfigField, expr: AstExpr, path: readonly string[]): void {
    const type = this.reading.annotations.get(field)?.type;
    if (!type || !isScalarType(type)) return;
    const written = this.textAt(expr.location);
    const elsewhere = this.typeOfValue(expr, path, written);
    if (elsewhere) this.add(valueOfType(expr.location, typeNamed(elsewhere)), type, `${this.textAt(type.location)} = ${elsewhere} ${written}`);
  }

  private value(expr: AstExpr, expected: ExpectedType, path: readonly string[]): void {
    const time = isTime(this.target.type, path) ? textOf(expr) : undefined;
    if (time === undefined ? isKnownToFit(expr, expected, this.readsNumbers) : readsAsTime(time)) return;
    if (!this.isTopLevel && globalsIn(expr).some(({ name }) => !this.document.definitions.isType(name))) return;
    const { begin, end } = expr.location;
    const { lines } = this.reading.movedBy;
    const range = { start: { line: begin.line + lines, character: begin.column }, end: { line: end.line + lines, character: end.column } };
    if (this.document.errors.some((error) => rangesMeet(error, range))) return;
    const written = this.textAt(expr.location);
    if (time !== undefined) {
      const key = path.at(-1)!;
      return this.add(expr, typeNamed("number"), `${key}: time = ${written}`, takesTimeMessage(key, "0.5"));
    }
    const elsewhere = this.typeOfValue(expr, path, written);
    if (elsewhere) return this.check(valueOfType(expr.location, typeNamed(elsewhere)), expected, `${elsewhere} ${written}`);
    if (expected.written === "" && literalType(expr) === "s") {
      const block = [this.target.type, ...expected.path].join(".");
      return this.add(expr, typeNamed("number"), `${block} = ${written}`, wantsBlockMessage(block));
    }
    const place = typeAt(this.target.type, expected);
    const isText = literalType(expr) === undefined && takesText(expected) && (this.assigned(path, written)?.storyText ?? true);
    this.add(expr, isText ? new AstTypeUnion(HIDDEN, [place, typeNamed(SCALAR_NAMES["t"]!)]) : place, `${pathText(expected)}${isText ? " | text" : ""} = ${written}`);
  }

  private table({ span, fields }: ConfigValue & { kind: "table" }, expected: ExpectedType | undefined, isInList: boolean): boolean {
    if (!expected) return false;
    const isWrong = takesNoTable(expected);
    const isRead = fields.every((field) => field.kind === "field" || (field.kind === "item" && !field.misread));
    if (!isWrong && !(isInList && isRead && writtenType(expected.written) !== undefined)) return false;
    const { offset, lines } = this.reading.movedBy;
    const index = this.document.cache.lineIndex(this.document.text);
    const positionOf = (at: number) => {
      const { line, column } = index.position(at + offset);
      return new Position(line - lines, column);
    };
    const location = new Location(positionOf(span.from), positionOf(span.to));
    this.check(isWrong ? tableShape(fields, location) : keysOf(fields, location), expected, `${isWrong ? "table" : "keys"} ${this.textAt(location)}`);
    return isWrong;
  }

  private typeOfValue(expr: AstExpr, path: readonly string[], written: string): string | undefined {
    return this.kindOfMissing(expr, path, written) ?? this.typeSetElsewhere(expr, path, written);
  }

  private kindOfMissing(expr: AstExpr, path: readonly string[], written: string): string | undefined {
    if (!(expr instanceof AstExprIndexName) || !(expr.expr instanceof AstExprGlobal)) return undefined;
    const kind = expr.expr.name;
    if (!this.document.definitions.isType(kind) || this.document.definitions.view.entry(kind, expr.index) !== undefined) return undefined;
    return this.assigned(path, written)?.typeOf === "object" ? kind : undefined;
  }

  private typeSetElsewhere(expr: AstExpr, path: readonly string[], written: string): string | undefined {
    const global = globalAt(expr);
    if (global === undefined || this.document.ownGlobals.has(global) || this.document.definitions.isType(global)) return undefined;
    const assigned = this.assigned(path, written);
    if (!assigned || !SCALARS.has(assigned.typeOf)) return undefined;
    return this.readsNumbers && assigned.holdsNumber ? "number" : assigned.typeOf;
  }

  private assigned(path: readonly string[], written: string): AssignedValueType | undefined {
    return this.document.definitions.assignedType(this.target.type, this.target.name, path.join("."), written);
  }

  private textAt({ begin, end }: Location): string {
    const { starts } = this.document.cache.lineIndex(this.document.text);
    const { lines } = this.reading.movedBy;
    return this.document.text.slice(starts[begin.line + lines]! + begin.column, starts[end.line + lines]! + end.column);
  }

  private check(value: AstExpr, expected: ExpectedType, written: string): void {
    this.add(value, typeAt(this.target.type, expected), `${pathText(expected)} = ${written}`);
  }

  private add(value: AstExpr, type: AstType, key: string, message?: string): void {
    const { location } = value;
    const local = new AstLocal("_", new Location(location.begin, location.begin), undefined, 0, 0, type);
    this.found.push({ statement: new AstStatLocal(location, [local], [value], undefined), key, message });
  }
}

export function readDefinitionValues(
  uri: string,
  tree: Tree,
  text: string,
  definitions: Definitions,
  errors: readonly Range[],
  cache: LuauDocumentCache = new LuauDocumentCache(),
): LuauUnit[] {
  const read = (from: number, to: number) => text.slice(from, to);
  const units = readDocumentUnits(tree, text, false, cache);
  const { defines } = getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, units, cache);
  const document = { uri, text, definitions, errors, ownGlobals: globalsSetIn(units.prelude.root), cache };
  return defines.flatMap((define) => {
    const target = definedTarget(define, read);
    if (!target || !definitions.isType(target.type) || amendRejection(define, read)) return [];
    return new DefinitionValues(definitionReading(define, tree, text, cache), define, target, document).unit();
  });
}
