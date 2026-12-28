import { rangesMeet } from "../../diagnostics/compilerDiagnostics";
import { fileDeclarationsOf } from "../../lower/luau/fileDeclarations";
import { KIND_DEFAULTS } from "../../syntax/amendSyntax";
import type { LuauUnit } from "../../typecheck/bridge/LuauDocumentChecker";
import { type AnalysisDocumentInput, unitMode, unitsToCheck } from "../../typecheck/bridge/SparkdownAnalysis";
import {
  AstExprCall,
  AstExprConstantString,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprSparkdownConditionalAlternator,
  AstExprSparkdownNew,
  AstExprSparkdownSequentialAlternator,
  AstExprVarargs,
  AstTypeReference,
  type AstExpr,
  type AstLocal,
} from "../../typecheck/luau/Ast";
import type { Range } from "../../types/diagnosticTypes";
import type { ArgumentCounts } from "../tables/definitionProperties";
import type { DefinedTarget } from "./definitionReadings";
import { KindsNamed, type Locals, namesWrittenIn, NO_LOCALS, partsOf, rangeIn, type ReadPart, withoutGroups, writtenAs } from "./givenProperties";
import type { ProgramDefinitions } from "./undeclaredProperties";

type Form = "new" | "colon" | "dot";

interface CallWords {
  called: string;
  form: Form;
  takesSelf: boolean;
  writesSelf: boolean;
}

export interface DefinitionCall extends CallWords {
  judged: Range;
  isReported: boolean;
}

export interface DefinitionCallWarning {
  range: Range;
  message: string;
}

export interface DefinitionCalls {
  calls: readonly DefinitionCall[];
  warnings: readonly DefinitionCallWarning[];
}

interface Expected {
  count: number;
  isLeast: boolean;
  isTooFew: boolean;
}

interface Receiver {
  target: DefinedTarget;
  path: readonly string[];
  isMade: boolean;
}

const LUAU_COUNT = /expects (at least )?(\d+) (?:to (\d+) )?arguments?, but (?:only )?(none|\d+) (?:is|are) specified/;

const TAKES_MORE_VALUES = [AstExprCall, AstExprVarargs, AstExprIfElse, AstExprSparkdownConditionalAlternator, AstExprSparkdownSequentialAlternator];

function countWords({ called, form, takesSelf, writesSelf }: CallWords, { count, isLeast, isTooFew }: Expected, given: number): string {
  const selfIsApart = takesSelf && (form === "colon" || writesSelf);
  const apart = selfIsApart ? 1 : 0;
  const needed = count - apart;
  const got = given - apart;
  const place = !takesSelf || form !== "dot" ? "" : selfIsApart ? " after `self`" : " with `self` first";
  const wanted = `${isLeast ? "at least " : ""}${needed} argument${needed === 1 ? "" : "s"}${place}`;
  const passed = got === 0 ? "there weren't any passed to it" : `${isTooFew ? "only " : ""}got ${got}`;
  const message = `Function call to ${called} requires ${wanted}, but ${passed}`;
  if (form === "dot" && takesSelf && !writesSelf && isTooFew) return `${message}. Did you mean \`:\` instead of \`.\`?`;
  if (form !== "colon" || takesSelf) return message;
  const counted = `${message}, because \`:\` passes the value before it as the first argument`;
  return isTooFew ? counted : `${counted}. Did you mean \`.\` instead of \`:\`?`;
}

export function reworded(call: DefinitionCall, message: string): string {
  const found = LUAU_COUNT.exec(message);
  if (!found) return message;
  const [, atLeast, least, most, specified] = found;
  const given = specified === "none" ? 0 : Number(specified);
  return countWords(call, { count: Number(most ?? least), isLeast: atLeast !== undefined, isTooFew: given < Number(least) }, given);
}

const keyRead = (expr: AstExpr): string | undefined => {
  if (expr instanceof AstExprIndexName) return expr.index;
  return expr instanceof AstExprIndexExpr && expr.index instanceof AstExprConstantString ? expr.index.value : undefined;
};

class CallReader {
  readonly calls: DefinitionCall[] = [];
  readonly warnings: DefinitionCallWarning[] = [];
  private readonly kinds: KindsNamed;
  private readonly seen = new Set<string>();

  constructor(
    private readonly definitions: ProgramDefinitions,
    private readonly errors: readonly Range[],
    private readonly mayGiveName: (type: string, key: string) => boolean,
    private readonly textAt: (range: Range) => string,
    private readonly isAlias: (name: string) => boolean,
    parts: readonly ReadPart[],
  ) {
    this.kinds = new KindsNamed(definitions, parts);
    for (const part of parts) {
      const { made, calls } = namesWrittenIn(part.node);
      for (const maker of made) this.readMaker(maker, part);
      for (const call of calls) this.readCall(call, part);
    }
  }

  private readMaker(made: AstExprSparkdownNew, part: ReadPart): void {
    const target = made.definition && this.kinds.kindOf(made.definition, part.locals);
    const counts = target && this.definitions.makerCounts(target.type, target.name);
    if (!counts) return;
    const judged = rangeIn(part, made.location);
    const range = { start: judged.start, end: rangeIn(part, made.definition!.location).end };
    const words: CallWords = { called: `\`init\` of \`${writtenAs(target)}\``, form: "new", takesSelf: false, writesSelf: false };
    const beside = counts.takesSelf ? 1 : 0;
    const passed = { ...counts, least: Math.max(counts.least - beside, 0), most: counts.most === undefined ? undefined : counts.most - beside };
    if (passed.most === undefined || passed.most >= 0) this.count(words, passed, made.args, made.args.length, judged, range);
  }

  private readCall({ func, args }: AstExprCall, part: ReadPart): void {
    const called = keyRead(func);
    if (called === undefined || !(func instanceof AstExprIndexName || func instanceof AstExprIndexExpr)) return;
    const form = func instanceof AstExprIndexName && func.op === ":" ? "colon" : "dot";
    const range = rangeIn(part, func.location);
    const counts = this.countsOf(func.expr, called, part.locals);
    const words = { called: `\`${called}\``, form } as const;
    if (counts) {
      const { takesSelf } = counts;
      const writesSelf = form === "dot" && takesSelf && args[0] !== undefined && this.isSame(func.expr, args[0], part);
      this.count({ ...words, takesSelf, writesSelf }, counts, args, args.length + (form === "colon" ? 1 : 0), range, range);
    } else if (form === "colon" && this.definitions.functionsWithSelf().has(called)) {
      this.add({ ...words, takesSelf: true, writesSelf: false, judged: range, isReported: false });
    }
  }

  private countsOf(on: AstExpr, called: string, locals: Locals): ArgumentCounts | undefined {
    const receiver = this.receiverOf(on, locals);
    if (!receiver) return undefined;
    const { target, path, isMade } = receiver;
    if (isMade && [...path, called].some((key) => this.mayGiveName(target.type, key))) return undefined;
    return this.definitions.functionCounts(target.type, target.name, [...path, called]);
  }

  private receiverOf(on: AstExpr, locals: Locals): Receiver | undefined {
    const expr = withoutGroups(on);
    const named = this.kinds.kindOf(expr, locals);
    if (named) return { target: named, path: [], isMade: false };
    const held = this.kinds.valueOf(expr, locals);
    const kind = held && this.kindAnnotated(held.local);
    if (kind) return { target: { type: kind, name: KIND_DEFAULTS }, path: [], isMade: true };
    if (held) return held.value && this.receiverOf(held.value, NO_LOCALS);
    if (expr instanceof AstExprSparkdownNew) {
      const target = expr.definition && this.kinds.kindOf(expr.definition, locals);
      return target && { target, path: [], isMade: true };
    }
    const key = keyRead(expr);
    const around = key !== undefined && (expr instanceof AstExprIndexName || expr instanceof AstExprIndexExpr) ? this.receiverOf(expr.expr, locals) : undefined;
    if (!around) return undefined;
    const { target, path, isMade } = around;
    const isNamed = !isMade && target.name === KIND_DEFAULTS && path.length === 0 && this.definitions.view.entry(target.type, key!) !== undefined;
    return isNamed ? { target: { type: target.type, name: key! }, path, isMade } : { target, path: [...path, key!], isMade };
  }

  private kindAnnotated({ annotation }: AstLocal): string | undefined {
    const name = annotation instanceof AstTypeReference && !annotation.prefix ? annotation.name : undefined;
    return name !== undefined && this.definitions.isType(name) && !this.isAlias(name) ? name : undefined;
  }

  private isSame(one: AstExpr, other: AstExpr, part: ReadPart): boolean {
    const [first, second] = [one, other].map((expr) => this.textAt(rangeIn(part, withoutGroups(expr).location)).replace(/\s/g, ""));
    return first === second;
  }

  private count(words: CallWords, { least, most }: ArgumentCounts, args: readonly AstExpr[], given: number, judged: Range, range: Range): void {
    const last = args.at(-1);
    const isTooFew = given < least && !TAKES_MORE_VALUES.some((kind) => last instanceof kind);
    const isTooMany = most !== undefined && given - (last instanceof AstExprVarargs ? 1 : 0) > most;
    const isReported = (isTooFew || isTooMany) && !this.errors.some((error) => rangesMeet(error, range));
    if (this.add({ ...words, judged, isReported }) && isReported) {
      this.warnings.push({ range, message: countWords(words, { count: most ?? least, isLeast: most === undefined, isTooFew }, given) });
    }
  }

  private add(call: DefinitionCall): boolean {
    const { start, end } = call.judged;
    const place = `${start.line}:${start.character}-${end.line}:${end.character}`;
    if (this.seen.has(place)) return false;
    this.seen.add(place);
    this.calls.push(call);
    return true;
  }
}

const isChecked = (unit: LuauUnit, { mode }: AnalysisDocumentInput): boolean => unitMode(unit, mode) !== "nocheck";

export function readDefinitionCalls(
  input: AnalysisDocumentInput,
  definitions: ProgramDefinitions,
  errors: readonly Range[],
  mayGiveName: (type: string, key: string) => boolean,
): DefinitionCalls {
  if (!definitions.givesFunctions()) return { calls: [], warnings: [] };
  const declarations = fileDeclarationsOf(input.tree, () => input.text, input.cache);
  const isAlias = (name: string): boolean => declarations.find("typeDeclaration", name) !== undefined;
  const parts = partsOf(unitsToCheck(input).units.filter((unit) => isChecked(unit, input)));
  const lines = input.text.split("\n");
  const textAt = ({ start, end }: Range): string =>
    lines
      .slice(start.line, end.line + 1)
      .map((line, at, { length }) => line.slice(at === 0 ? start.character : 0, at === length - 1 ? end.character : undefined))
      .join("\n");
  return new CallReader(definitions, errors, mayGiveName, textAt, isAlias, parts);
}
