import type { Tree } from "@lezer/common";
import { rangesMeet } from "../../diagnostics/compilerDiagnostics";
import type { ConfigField, ConfigValue } from "../../lower/define/configDefineReading";
import { getDocumentLintFacts } from "../../lint/luauLintFacts";
import { constantNumber } from "../../lower/define/configDefineEval";
import type { SourceSpan } from "../../lower/define/structSource";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import { innermostNodeAt } from "../../syntax/cstTraversal";
import { isConfigDefineKind } from "../../syntax/defineSyntax";
import { LocalBindings } from "../../syntax/localBinding";
import { globalsIn } from "../../typecheck/bridge/definitionShapes";
import { documentLine, isLuauFile, readDocumentUnits, type LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { bodyDeclarationsOf } from "../../typecheck/bridge/bodyLocals";
import { LuauDocumentCache } from "../../typecheck/bridge/luauDocumentCache";
import type { LuauAstUnit } from "../../typecheck/bridge/luauReadTypes";
import { luauOffsetPosition, luauPositionOffset } from "../../typecheck/bridge/readLuauAst";
import { type AnalysisDocumentInput, unitsToCheck } from "../../typecheck/bridge/SparkdownAnalysis";
import {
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
  AstExprLocal,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprSparkdownSequentialAlternator,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstStatAssign,
  AstStatCompoundAssign,
  AstStatExpr,
  AstStatFunction,
  AstStatLocal,
  AstStatTypeAlias,
  AstStatTypeFunction,
  AstTypeReference,
  QuoteStyle,
  TableItemKind,
  UnaryOp,
  visitAst,
  type AstExpr,
  type AstLocal,
  type AstNode,
} from "../../typecheck/luau/Ast";
import { sparkdownValue } from "../../typecheck/luau/AstUtils";
import { armFlowOf } from "../../typecheck/luau/DataFlowGraph";
import type { Location } from "../../typecheck/luau/Location";
import type { Range, SparkDiagnostic } from "../../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { closeMatchOf } from "../../diagnostics/messageFormatting";
import { publishedDataField, wordingOfReport } from "../../diagnostics/wordedDiagnostics";
import { isLuauName } from "../../syntax/ruleNames";
import { isRecursiveType, knownDefinitionProperties, writesProperty } from "../tables/definitionProperties";
import { isDescribed, type Level, levelsInField, listedIn, namesKey, ownLevel, takesAnyKey, undeclaredIn } from "../tables/heldDefinitions";
import { literalType } from "./definitionAnnotationTypes";
import { type DefinedTarget, definitionReading } from "./definitionReadings";
import { listGaps } from "./definitionLists";
import listDiagnostics from "./definitionLists.diagnostics.ts";
import { numbersOutOfRange, outOfRangeReport, type Schemas } from "./definitionRanges";
import diagnostics from "./givenProperties.diagnostics.ts";
import { type CheckedDocument, type DefinitionWarning, givenValuesUnits, globalsSetIn, SCALAR_NAMES, typeNamed, valueOfType } from "./definitionValueTypes";
import { refusedGivenValues, withoutValuesAt } from "./givenValueRules";
import { type ProgramDefinitions, undeclaredProperty } from "./undeclaredProperties";

const INIT = "init";
const SELF = "self";

export type Locals = ReadonlyMap<string, AstLocal>;

interface InitWrite {
  on: AstExpr;
  value: AstExpr | undefined;
}

interface PlaceWrite {
  to: AstExpr;
  value: AstExpr | undefined;
}

interface NamesWritten {
  made: readonly AstExprSparkdownNew[];
  calls: readonly AstExprCall[];
  types: ReadonlySet<string>;
  values: ReadonlyMap<AstLocal, AstExpr>;
  assigned: ReadonlySet<string>;
  owners: ReadonlyMap<AstLocal, AstExpr>;
  inits: readonly InitWrite[];
  writes: readonly PlaceWrite[];
}

export interface ReadPart {
  node: AstNode;
  unit: LuauUnit;
  locals: Locals;
  movedBy: number;
}

export const NO_LOCALS: Locals = new Map();

const written = new WeakMap<AstNode, NamesWritten>();

const nameOf = (expr: AstExpr): string | undefined => (expr instanceof AstExprLocal ? expr.local.name : expr instanceof AstExprGlobal ? expr.name : undefined);

export function namesWrittenIn(root: AstNode): NamesWritten {
  const known = written.get(root);
  if (known) return known;
  const made: AstExprSparkdownNew[] = [];
  const calls: AstExprCall[] = [];
  const types = new Set<string>();
  const values = new Map<AstLocal, AstExpr>();
  const assigned = new Set<string>();
  const inits: InitWrite[] = [];
  const writes: PlaceWrite[] = [];
  const owners = new Map<AstLocal, AstExpr>();
  const write = (target: AstExpr, value?: AstExpr): void => {
    const name = nameOf(target);
    if (name !== undefined) assigned.add(name);
    if (target instanceof AstExprIndexName && target.index === INIT) inits.push({ on: target.expr, value });
    else writes.push({ to: target, value });
  };
  const visitor = {
    visit(node: AstNode) {
      if (node instanceof AstExprSparkdownNew) made.push(node);
      else if (node instanceof AstExprCall) calls.push(node);
      else if (node instanceof AstExprFunction) for (const { name } of node.generics) types.add(name);
      else if (node instanceof AstStatTypeAlias || node instanceof AstStatTypeFunction) types.add(node.name);
      else if (node instanceof AstStatLocal) node.vars.forEach((local, at) => node.values[at] && values.set(local, node.values[at]));
      else if (node instanceof AstStatAssign) node.vars.forEach((target, at) => write(target, node.values[at]));
      else if (node instanceof AstStatCompoundAssign) write(node.variable);
      else if (node instanceof AstStatFunction) {
        write(node.name, node.func);
        const receiver = node.func.self ?? node.func.args[0];
        if (node.name instanceof AstExprIndexName && receiver?.name === SELF) owners.set(receiver, node.name.expr);
      } else if (node instanceof AstStatExpr) for (const block of armFlowOf(node)?.blocks ?? []) visitAst(block, visitor);
      return true;
    },
  };
  visitAst(root, visitor);
  const found = { made, calls, types, values, assigned, owners, inits, writes };
  written.set(root, found);
  return found;
}

export function partsOf(units: readonly LuauUnit[]): ReadPart[] {
  return units.flatMap((unit): ReadPart[] => {
    const story = [...(unit.story?.statements.values() ?? [])].flat();
    return [
      { node: unit.root, unit, locals: NO_LOCALS, movedBy: unit.firstLine ?? 0 },
      ...story.flatMap((read) => ("expr" in read ? [{ node: read.expr, unit, locals: read.locals, movedBy: read.firstLine }] : [])),
    ];
  });
}

interface WrittenScript {
  tree: Tree;
  text: string;
  uri: string;
  cache: LuauDocumentCache;
}

const NO_KIND = Symbol("no kind");

type KindWritten = string | typeof NO_KIND | undefined;

const isWrittenValue = (expr: AstExpr): boolean => expr instanceof AstExprTable || typeWritten(expr) !== undefined;

const GLOBALS = "_G";

const isInit = (key: AstExpr | undefined): boolean => key instanceof AstExprConstantString && key.value === INIT;

function globalNamed(expr: AstExpr): string | undefined {
  if (expr instanceof AstExprGlobal) return expr.name === GLOBALS ? undefined : expr.name;
  const isInGlobals = (expr instanceof AstExprIndexName || expr instanceof AstExprIndexExpr) && expr.expr instanceof AstExprGlobal && expr.expr.name === GLOBALS;
  if (!isInGlobals) return undefined;
  if (expr instanceof AstExprIndexName) return expr.index;
  return expr.index instanceof AstExprConstantString ? expr.index.value : undefined;
}

function ownerOf(expr: AstExpr): string | AstLocal | undefined {
  const name = globalNamed(expr);
  if (name !== undefined) return name;
  if (expr instanceof AstExprLocal) return expr.local;
  const isWithin = expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion || expr instanceof AstExprIndexName || expr instanceof AstExprIndexExpr;
  return isWithin ? ownerOf(expr.expr) : undefined;
}

function nameNodeOf(expr: AstExpr): AstExprGlobal | undefined {
  if (expr instanceof AstExprGlobal) return expr;
  return expr instanceof AstExprGroup || expr instanceof AstExprIndexName ? nameNodeOf(expr.expr) : undefined;
}

type GlobalWrites = ReadonlyMap<string, readonly (PlaceWrite & { names: NamesWritten })[]>;

function globalWritesIn(scripts: readonly WrittenScript[]): GlobalWrites {
  const found = new Map<string, (PlaceWrite & { names: NamesWritten })[]>();
  for (const { uri, tree, text, cache } of scripts) {
    const units = readDocumentUnits(tree, text, isLuauFile(uri), cache);
    const { roots } = getDocumentLintFacts(tree, text, cache.lineIndex(text).starts, units, cache);
    for (const { root } of [...roots, ...units.flows.flatMap(({ withArms }) => withArms ?? [])]) {
      const names = namesWrittenIn(root);
      for (const write of names.writes) {
        const owner = ownerOf(write.to);
        if (typeof owner !== "string") continue;
        const writes = found.get(owner);
        if (writes) writes.push({ ...write, names });
        else found.set(owner, [{ ...write, names }]);
      }
    }
  }
  return found;
}

class KindsHeld {
  private writes: GlobalWrites | undefined;

  constructor(
    private readonly scripts: readonly WrittenScript[],
    private readonly isKind: (name: string) => boolean,
  ) {}

  givenInit({ on, value }: InitWrite, names: NamesWritten, kindAround: () => string | undefined): KindWritten[] {
    const isPlain = value !== undefined && isWrittenValue(withoutGroups(value));
    return this.heldBy(on, false, names, kindAround, new Set()).filter((kind) => kind !== undefined || !isPlain);
  }

  private heldBy(expr: AstExpr, isInside: boolean, names: NamesWritten, kindAround: () => string | undefined, seen: Set<string | AstLocal>): KindWritten[] {
    const within = (value: AstExpr | undefined): KindWritten[] =>
      value ? [...this.heldBy(value, false, names, kindAround, seen), ...this.heldBy(value, true, names, kindAround, seen)] : [undefined];
    const name = globalNamed(expr);
    if (name !== undefined) return this.heldByGlobal(name, isInside, seen);
    if (expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion) return this.heldBy(expr.expr, isInside, names, kindAround, seen);
    if (expr instanceof AstExprSparkdownPicture) return this.heldBy(expr.base, isInside, names, kindAround, seen);
    if (expr instanceof AstExprIndexName || expr instanceof AstExprIndexExpr) return this.heldBy(expr.expr, true, names, kindAround, seen);
    if (expr instanceof AstExprTable && isInside) return expr.items.flatMap(({ key, value }) => (isInit(key) ? [] : within(value)));
    if (expr instanceof AstExprSparkdownNew || expr instanceof AstExprFunction || isWrittenValue(expr)) return [NO_KIND];
    if (!(expr instanceof AstExprLocal) || names.assigned.has(expr.local.name)) return [undefined];
    const { local } = expr;
    const held = names.owners.get(local) ?? names.values.get(local);
    const isReceiver = local.name === SELF && (!held || (held instanceof AstExprTypeAssertion && held.expr instanceof AstExprConstantNil));
    if (isReceiver) return [local.functionDepth <= 1 ? kindAround() : undefined];
    if (!held) return [undefined];
    if (!isInside) return this.heldBy(held, false, names, kindAround, seen);
    if (seen.has(local)) return [];
    seen.add(local);
    return [...this.heldBy(held, true, names, kindAround, seen), ...names.writes.flatMap(({ to, value }) => (ownerOf(to) === local ? within(value) : []))];
  }

  private heldByGlobal(name: string, isInside: boolean, seen: Set<string | AstLocal>): KindWritten[] {
    if (this.isKind(name)) return [name];
    const place = `${name}${isInside ? "." : ""}`;
    if (seen.has(place)) return [];
    seen.add(place);
    this.writes ??= globalWritesIn(this.scripts);
    const held = (this.writes.get(name) ?? []).flatMap(({ to, value, names }): KindWritten[] => {
      const isWhole = globalNamed(to) === name;
      if (!isWhole && !isInside) return [];
      if (!value) return [undefined];
      const heldIn = (inside: boolean) => this.heldBy(value, inside, names, () => undefined, seen);
      return isWhole ? heldIn(isInside) : [...heldIn(false), ...heldIn(true)];
    });
    return [name, ...held];
  }
}

export function initsWrittenIn(scripts: readonly WrittenScript[], isKind: (name: string) => boolean): (type: string) => boolean {
  const kinds = new Set<KindWritten>();
  const held = new KindsHeld(scripts, isKind);
  for (const { uri, tree, text, cache } of scripts) {
    if (!text.includes(INIT)) continue;
    const units = readDocumentUnits(tree, text, isLuauFile(uri), cache);
    const { starts } = cache.lineIndex(text);
    const kindAround = ({ lines = [] }: LuauAstUnit, { location: { begin } }: AstExpr): string | undefined => {
      const at = starts[lines[begin.line] ?? begin.line]! + begin.column;
      const define = getDocumentLintFacts(tree, text, starts, units, cache).defines.findLast(({ from, to }) => from <= at && at < to);
      return define && definitionReading(define, tree, text, cache).target?.type;
    };
    for (const part of [units.prelude, ...units.flows, ...units.definitions, ...units.definitionFunctions]) {
      const unit = part.withArms ?? part;
      const names = namesWrittenIn(unit.root);
      for (const init of names.inits) for (const kind of held.givenInit(init, names, () => kindAround(unit, init.on))) kinds.add(kind);
    }
  }
  return (type) => kinds.has(type) || kinds.has(undefined);
}

const givesToInit = ({ type, name }: DefinedTarget, view: ProgramDefinitions["view"], setsInit: (type: string) => boolean): boolean =>
  writesProperty(view, type, name, INIT) || setsInit(type);

export class KindsNamed {
  private readonly values = new Map<AstLocal, AstExpr>();
  private readonly assigned = new Set<string>();

  constructor(
    private readonly definitions: Pick<ProgramDefinitions, "isType" | "view">,
    parts: readonly ReadPart[],
  ) {
    for (const { node } of parts) {
      const { values, assigned } = namesWrittenIn(node);
      for (const [local, value] of values) this.values.set(local, value);
      for (const name of assigned) this.assigned.add(name);
    }
  }

  valueOf(expr: AstExpr, locals: Locals): { local: AstLocal; value: AstExpr | undefined } | undefined {
    const local = expr instanceof AstExprLocal ? expr.local : expr instanceof AstExprGlobal ? locals.get(expr.name) : undefined;
    return local && { local, value: this.assigned.has(local.name) ? undefined : this.values.get(local) };
  }

  kindOf(expr: AstExpr, locals: Locals): DefinedTarget | undefined {
    if (expr instanceof AstExprGroup) return this.kindOf(expr.expr, locals);
    if (expr instanceof AstExprSparkdownPicture) return this.kindOf(expr.base, NO_LOCALS);
    const held = this.valueOf(expr, locals);
    if (held) return held.value && this.kindOf(held.value, NO_LOCALS);
    if (expr instanceof AstExprGlobal) return this.definitions.isType(expr.name) ? { type: expr.name, name: KIND_DEFAULTS } : undefined;
    if (!(expr instanceof AstExprIndexName)) return undefined;
    const kind = this.kindOf(expr.expr, locals);
    const isNamed = kind?.name === KIND_DEFAULTS && this.definitions.view.entry(kind.type, expr.index) !== undefined;
    return isNamed ? { type: kind.type, name: expr.index } : undefined;
  }
}

class GivenToNew {
  readonly units: LuauUnit[] = [];
  readonly refused: SparkDiagnostic[] = [];
  readonly diagnostics: SparkDiagnostic[] = [];
  readonly warnings: DefinitionWarning[] = [];
  private readonly refusedPlaces: Range[] = [];
  private readonly constants = new WeakSet<SourceSpan>();
  private readonly kinds: KindsNamed;

  constructor(
    private readonly definitions: ProgramDefinitions,
    private readonly document: CheckedDocument,
    private readonly setsInit: (type: string) => boolean,
    private readonly schemas: Schemas,
    parts: readonly ReadPart[],
  ) {
    const seen = new Set<string>();
    this.kinds = new KindsNamed(definitions, parts);
    for (const part of parts) {
      for (const made of namesWrittenIn(part.node).made) {
        const { start } = rangeIn(part, made.location);
        const place = `${start.line}:${start.character}`;
        if (seen.has(place)) continue;
        seen.add(place);
        this.read(made, part);
      }
    }
  }

  private read({ definition, args }: AstExprSparkdownNew, part: ReadPart): void {
    if (args.length === 0 || !definition) return;
    const target = this.kinds.kindOf(definition, part.locals);
    const { view } = this.definitions;
    if (!target || givesToInit(target, view, this.setsInit)) return;
    const given = withoutGroups(args[0]!);
    if (isRecursiveType(view, target.type)) {
      if (given instanceof AstExprTable) this.refuse(target, this.fieldsOf(given, part, new Map(), new Map()));
      return;
    }
    if (!knownDefinitionProperties(view, target.type, target.name, [], true).described) return;
    if (given instanceof AstExprTable) this.table(target, given, part);
    this.unused(target, args, part);
  }

  private typeHeldBy(local: AstLocal): string | undefined {
    const { annotation } = local;
    const type = annotation instanceof AstTypeReference && !annotation.prefix ? annotation.name : undefined;
    return type === "number" || type === "string" || type === "boolean" ? type : undefined;
  }

  private isNoPlainTable(expr: AstExpr, locals: Locals): boolean {
    if (expr instanceof AstExprGroup) return this.isNoPlainTable(expr.expr, locals);
    if (expr instanceof AstExprIfElse) return this.isNoPlainTable(expr.trueExpr, locals) && this.isNoPlainTable(expr.falseExpr, locals);
    if (expr instanceof AstExprFunction || expr instanceof AstExprSparkdownNew || (expr instanceof AstExprUnary && expr.op === UnaryOp.Not)) return true;
    if (this.kinds.kindOf(expr, locals)) return true;
    const held = this.kinds.valueOf(expr, locals);
    if (held) return this.typeHeldBy(held.local) !== undefined || (held.value !== undefined && this.isNoPlainTable(held.value, NO_LOCALS));
    const type = typeWritten(expr);
    return type !== undefined && type !== "nil";
  }

  private unused(target: DefinedTarget, args: readonly AstExpr[], part: ReadPart): void {
    const unused = args.filter((arg, at) => (at === 0 ? this.isNoPlainTable(arg, part.locals) : holdsValue(arg)));
    if (unused.length === 0) return;
    const { start } = rangeIn(part, unused[0]!.location);
    const { end } = rangeIn(part, unused.at(-1)!.location);
    const kind = writtenAs(target);
    this.push({ start, end }, report(diagnostics["unused-new-argument"], { kind }));
  }

  private unnamed(target: DefinedTarget, { items }: AstExprTable, part: ReadPart): void {
    const kind = writtenAs(target);
    for (const { kind: form, value } of items) {
      if (form !== TableItemKind.List || !holdsValue(value)) continue;
      this.push(rangeIn(part, value.location), report(diagnostics["unnamed-new-property"], { kind }));
    }
  }

  private hasError(range: Range): boolean {
    return [...this.document.errors, ...this.refusedPlaces].some((error) => rangesMeet(error, range));
  }

  private refuse(target: DefinedTarget, fields: readonly ConfigField[]): SourceSpan[] {
    const { uri, text, cache } = this.document;
    const index = cache.lineIndex(text);
    const rangeOf = ({ from, to }: SourceSpan): Range => {
      const [start, end] = [index.position(from), index.position(to)];
      return { start: { line: start.line, character: start.column }, end: { line: end.line, character: end.column } };
    };
    const lines = linesByKey(fields);
    const places: SourceSpan[] = [];
    for (const { span, told } of refusedGivenValues(target, fields, this.definitions, (value) => this.constants.has(value))) {
      const range = rangeOf(span);
      if (this.document.errors.some((error) => rangesMeet(error, range))) continue;
      this.refused.push({ range, ...told({ uri, range }), source: LANGUAGE_NAME, origin: "definition-ranges" });
      const place = lines.get(span.from) ?? span;
      places.push(place);
      this.refusedPlaces.push(rangeOf(place));
    }
    return places;
  }

  private push(range: Range, reported: Reported, data?: object): void {
    if (this.hasError(range)) return;
    this.diagnostics.push({ range, ...wordingOfReport(reported), ...publishedDataField(data, reported), source: LANGUAGE_NAME, origin: "types" });
  }

  private warn(range: Range, report: Reported): void {
    if (!this.hasError(range)) this.warnings.push({ range, report });
  }

  private table(target: DefinedTarget, given: AstExprTable, part: ReadPart): void {
    const locations = new Map<SourceSpan, Location>();
    const keys = new Map<ConfigField, Location>();
    const fields = this.fieldsOf(given, part, locations, keys, !isConfigDefineKind(target.type));
    const refused = this.refuse(target, fields);
    this.unnamed(target, given, part);
    this.names([ownLevel(this.definitions.view, target.type, target.name, true)], fields, (field) => rangeIn(part, keys.get(field)!));
    for (const found of numbersOutOfRange(fields, target, this.schemas)) {
      this.warn(rangeIn(part, locations.get(found.field.value.span)!), outOfRangeReport(found));
    }
    for (const item of listGaps(fields, target, this.definitions.view)) this.warn(rangeIn(part, keys.get(item)!), report(listDiagnostics["list-gap"]));
    const units = givenValuesUnits(
      {
        target,
        fields: withoutValuesAt(fields, refused),
        documentLine: (line) => documentLine(part.unit, line - part.movedBy),
        locationOf: ({ span }) => locations.get(span)!,
      },
      this.document,
    );
    this.units.push(...units);
  }

  private fieldsOf(table: AstExprTable, part: ReadPart, locations: Map<SourceSpan, Location>, keys: Map<ConfigField, Location>, isBody = false): ConfigField[] {
    const { starts } = this.document.cache.lineIndex(this.document.text);
    const spanOf = (location: Location): SourceSpan => {
      const { start, end } = rangeIn(part, location);
      return { from: starts[start.line]! + start.character, to: starts[end.line]! + end.character };
    };
    const valueOf = (expr: AstExpr): ConfigValue => {
      const inner = withoutGroups(expr);
      const span = spanOf(inner.location);
      const settled = inner instanceof AstExprTable ? undefined : this.settled(inner, part);
      const tableOf = (table: AstExprTable): ConfigValue => {
        const fields = this.fieldsOf(table, part, locations, keys);
        return { kind: "table", form: "table", fields, span, open: 0, close: 0, ...(fields.length < table.items.length && { dropsKeys: true }) };
      };
      const value: ConfigValue = inner instanceof AstExprTable ? tableOf(inner) : { kind: "scalar", expr: settled ?? inner, span, reported: settled === undefined };
      locations.set(value.span, inner.location);
      if (this.kinds.valueOf(inner, part.locals)?.local.isConst) this.constants.add(value.span);
      return value;
    };
    return table.items.flatMap((item): ConfigField[] => {
      const value = valueOf(item.value);
      const keySpan = item.key ? spanOf(item.key.location) : value.span;
      const line = { from: keySpan.from, to: value.span.to };
      if (item.kind === TableItemKind.List) return [{ kind: "item", line, value }];
      if (!(item.key instanceof AstExprConstantString)) {
        const number = item.key ? constantNumber(item.key) : null;
        if (!item.key || number === null) return [];
        const numberKey = { expr: item.key, span: keySpan };
        const numbered: ConfigField = isBody ? { kind: "field", key: String(number), keySpan, numberKey, line, value } : { kind: "item", number, numberKey, line, value };
        keys.set(numbered, item.key.location);
        locations.set(keySpan, item.key.location);
        return [numbered];
      }
      const field: ConfigField = { kind: "field", key: item.key.value, keySpan, line, value };
      keys.set(field, item.key.location);
      locations.set(keySpan, item.key.location);
      return [field];
    });
  }

  private settled(expr: AstExpr, part: ReadPart): AstExpr | undefined {
    const { location } = expr;
    if (expr instanceof AstExprConstantNil) return undefined;
    const held = this.kinds.valueOf(expr, part.locals);
    if (held) {
      const type = this.typeHeldBy(held.local);
      if (type) return valueOfType(location, typeNamed(type));
      const value = held.value && withoutGroups(held.value);
      if (value instanceof AstExprConstantString) return new AstExprConstantString(location, value.value, QuoteStyle.QuotedSimple);
      if (value instanceof AstExprConstantBool) return new AstExprConstantBool(location, value.value);
      if (value instanceof AstExprConstantNumber) return new AstExprConstantNumber(location, value.value);
      return undefined;
    }
    if (!readsOutside(expr, part.locals)) return expr;
    const type = typeWritten(expr);
    return type === undefined ? undefined : valueOfType(location, typeNamed(type));
  }

  private names(levels: readonly Level[], fields: readonly ConfigField[], rangeOf: (field: ConfigField) => Range): void {
    if (!levels.some(isDescribed)) return;
    for (const field of fields) {
      if (field.kind === "pending") continue;
      if (field.kind === "field" && !levels.some((level) => namesKey(level, field) || takesAnyKey(level))) {
        if (!field.numberKey) this.unknownName(levels, field.key, rangeOf(field));
        continue;
      }
      if (field.value.kind !== "table") continue;
      const inner = levelsInField(this.definitions.view, levels, field);
      const value = listedIn(inner, field.value);
      if (value.kind === "table") this.names(inner, value.fields, rangeOf);
    }
  }

  private unknownName(levels: readonly Level[], key: string, range: Range): void {
    const { starts } = this.document.cache.lineIndex(this.document.text);
    const text = this.document.text.slice(starts[range.start.line]! + range.start.character, starts[range.end.line]! + range.end.character);
    const found = undeclaredIn(levels, key).flatMap((undeclared) => undeclaredProperty(this.definitions, undeclared, "write", text) ?? []);
    const told = found.find(({ data }) => data) ?? found[0];
    if (!told) return;
    const match = closeMatchOf(told.data)?.match;
    const isKey = match !== undefined && (text !== key || isLuauName(match));
    this.push(range, told.report, isKey ? told.data : undefined);
  }
}

const linesByKey = (fields: readonly ConfigField[]): Map<number, SourceSpan> =>
  new Map(
    fields.flatMap((field): [number, SourceSpan][] => {
      const inner = field.kind !== "pending" && field.value.kind === "table" ? [...linesByKey(field.value.fields)] : [];
      return field.kind === "field" ? [[field.keySpan.from, field.line], ...inner] : inner;
    }),
  );

export const withoutGroups = (expr: AstExpr): AstExpr => (expr instanceof AstExprGroup ? withoutGroups(expr.expr) : expr);

const holdsValue = (expr: AstExpr): boolean => !(withoutGroups(expr) instanceof AstExprConstantNil) && !(expr instanceof AstExprVarargs);

export const writtenAs = ({ type, name }: DefinedTarget): string => (name === KIND_DEFAULTS ? type : `${type}.${name}`);

export function rangeIn({ unit, movedBy }: ReadPart, { begin, end }: Location): Range {
  return {
    start: { line: documentLine(unit, begin.line - movedBy), character: begin.column },
    end: { line: documentLine(unit, end.line - movedBy), character: end.column },
  };
}

function typeWritten(expr: AstExpr): string | undefined {
  const type = literalType(expr);
  return type === undefined ? (sparkdownValue(expr)?.type === "string" ? "string" : undefined) : (SCALAR_NAMES[type] ?? type);
}

function readsOutside(expr: AstExpr, locals: Locals): boolean {
  if (globalsIn(expr).some(({ name }) => locals.has(name))) return true;
  const { begin, end } = expr.location;
  let reads = false;
  visitAst(expr, {
    visit(node) {
      if (node instanceof AstExprLocal) reads ||= !(node.local.location.begin.ge(begin) && node.local.location.end.le(end));
      if (node instanceof AstExprVarargs || node instanceof AstExprSparkdownConditionalAlternator || node instanceof AstExprSparkdownSequentialAlternator) reads = true;
      return !reads;
    },
  });
  return reads;
}

const MAKES = /\bnew\b/;

type Given = Pick<GivenToNew, "units" | "diagnostics" | "warnings" | "refused">;

const NOTHING_GIVEN: Given = { units: [], diagnostics: [], warnings: [], refused: [] };

export function readGivenProperties(
  input: AnalysisDocumentInput,
  definitions: ProgramDefinitions,
  errors: readonly Range[],
  setsInit: (type: string) => boolean,
  schemas: Schemas,
): Given {
  const { uri, text } = input;
  if (!MAKES.test(text)) return NOTHING_GIVEN;
  const parts = partsOf(unitsToCheck(input).units);
  if (parts.every(({ node }) => namesWrittenIn(node).made.length === 0)) return NOTHING_GIVEN;
  const [prelude] = parts;
  const document: CheckedDocument = {
    uri,
    text,
    definitions: { ...definitions, assignedType: () => undefined },
    errors,
    ownGlobals: globalsSetIn(prelude!.unit.root),
    kindValues: [],
    cache: input.cache ?? new LuauDocumentCache(),
  };
  return new GivenToNew(definitions, document, setsInit, schemas, parts);
}

export function kindGivenProperties(
  input: AnalysisDocumentInput,
  definitions: Pick<ProgramDefinitions, "isType" | "view">,
  setsInit: (type: string) => boolean,
  made: { at: Range["start"]; definition: AstExpr },
): DefinedTarget | undefined {
  const parts = partsOf(unitsToCheck(input).units);
  const kinds = new KindsNamed(definitions, parts);
  const kind = kindMade(kinds, parts, input, made);
  return kind && !givesToInit(kind, definitions.view, setsInit) ? kind : undefined;
}

function startsAt(part: ReadPart, { location }: AstNode | AstLocal, { line, character }: Range["start"]): boolean {
  const { start } = rangeIn(part, location);
  return start.line === line && start.character === character;
}

function kindMade(kinds: KindsNamed, parts: readonly ReadPart[], input: AnalysisDocumentInput, made: { at: Range["start"]; definition: AstExpr }): DefinedTarget | undefined {
  for (const part of parts) {
    const found = namesWrittenIn(part.node).made.find((expr) => startsAt(part, expr, made.at));
    if (found) return found.definition && kinds.kindOf(found.definition, part.locals);
  }
  const owner = nameNodeOf(made.definition);
  if (!owner) return undefined;
  const { tree, text, cache } = input;
  const at = luauPositionOffset(owner.location.begin, text);
  const bindings = new LocalBindings(tree, (from, to) => text.slice(from, to), bodyDeclarationsOf(tree, () => text, cache));
  const bound = bindings.bindingAround(innermostNodeAt(tree, at), owner.name, at);
  if (bound === null) return kinds.kindOf(made.definition, NO_LOCALS);
  const { line, column } = luauOffsetPosition(bound, text, cache);
  const locals = parts.flatMap((part) => [...namesWrittenIn(part.node).values.keys()].filter((local) => startsAt(part, local, { line, character: column })));
  return locals[0] && kinds.kindOf(made.definition, new Map([[owner.name, locals[0]]]));
}
