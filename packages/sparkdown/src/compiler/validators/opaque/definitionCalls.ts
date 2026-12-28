import { rangesMeet } from "../../diagnostics/compilerDiagnostics";
import { report } from "../../diagnostics/defineDiagnostics.ts";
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
import type { Range, Reported } from "../../types/diagnosticTypes";
import type { ArgumentCounts } from "../tables/definitionProperties";
import diagnostics from "./definitionCalls.diagnostics.ts";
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
  mayTake?: readonly ArgumentCounts[];
}

export interface DefinitionCallWarning {
  range: Range;
  report: Reported;
}

export interface DefinitionCalls {
  calls: readonly DefinitionCall[];
  warnings: readonly DefinitionCallWarning[];
}

interface Expected {
  needed: number;
  isTooFew: boolean;
}

interface Receiver {
  target: DefinedTarget;
  path: readonly string[];
  isMade: boolean;
}

const LUAU_COUNT = /expects (at least )?(\d+) (?:to (\d+) )?arguments?, but (?:only )?(none|\d+) (?:is|are) specified/;

const TAKES_MORE_VALUES = [AstExprCall, AstExprVarargs, AstExprIfElse, AstExprSparkdownConditionalAlternator, AstExprSparkdownSequentialAlternator];

function plainReport(called: string, needed: number, given: number, isTooFew: boolean): Reported {
  if (!isTooFew) return needed === 1 ? report(diagnostics["too-many-arguments-for-one"], { called, given }) : report(diagnostics["too-many-arguments"], { called, needed, given });
  if (given > 0) return report(diagnostics["too-few-arguments"], { called, needed, given });
  return needed === 1 ? report(diagnostics["missing-argument"], { called }) : report(diagnostics["missing-arguments"], { called, needed });
}

function atLeastReport(called: string, needed: number, given: number): Reported {
  if (given > 0) return report(diagnostics["too-few-arguments-at-least"], { called, needed, given });
  return needed === 1 ? report(diagnostics["missing-argument-at-least"], { called }) : report(diagnostics["missing-arguments-at-least"], { called, needed });
}

function dotReport(called: string, needed: number, given: number, isTooFew: boolean, writesSelf: boolean): Reported {
  if (!isTooFew) return needed === 1 ? report(diagnostics["too-many-arguments-for-self"], { called, given }) : report(diagnostics["too-many-arguments-with-self"], { called, needed, given });
  if (writesSelf) return report(diagnostics["too-few-arguments-with-self"], { called, needed, given });
  if (given > 0) return report(diagnostics["too-few-arguments-without-self"], { called, needed, given });
  return needed === 1 ? report(diagnostics["missing-self"], { called }) : report(diagnostics["missing-self-and-arguments"], { called, needed });
}

function passedReport(called: string, needed: number, given: number, isTooFew: boolean): Reported {
  if (isTooFew) return report(diagnostics["too-few-arguments-after-colon"], { called, needed, given });
  return needed === 1 ? report(diagnostics["too-many-arguments-after-colon-for-one"], { called, given }) : report(diagnostics["too-many-arguments-after-colon"], { called, needed, given });
}

function countReport({ called, form, takesSelf, writesSelf }: CallWords, { needed, isTooFew }: Expected, given: number): Reported {
  if (form === "colon") return takesSelf ? plainReport(called, needed - 1, given - 1, isTooFew) : passedReport(called, needed, given, isTooFew);
  return form === "dot" && takesSelf ? dotReport(called, needed, given, isTooFew, writesSelf) : plainReport(called, needed, given, isTooFew);
}

export function reworded(call: DefinitionCall, message: string): Reported | undefined {
  const found = LUAU_COUNT.exec(message);
  if (!found) return undefined;
  const [, atLeast, least, most, specified] = found;
  const needed = Number(most ?? least);
  const given = specified === "none" ? 0 : Number(specified);
  if (call.mayTake && !call.mayTake.some((counts) => counts.most === (atLeast ? undefined : needed))) return undefined;
  if (!atLeast) return countReport(call, { needed, isTooFew: given < Number(least) }, given);
  return call.form === "colon" && call.takesSelf && needed > 1 ? atLeastReport(call.called, needed - 1, given - 1) : undefined;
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
    const words: CallWords = { called: `new ${writtenAs(target)}`, form: "new", takesSelf: false, writesSelf: false };
    const afterMade = (count: number): number => Math.max(count - 1, 0);
    const passed = { ...counts, least: afterMade(counts.least), most: counts.most === undefined ? undefined : afterMade(counts.most) };
    this.count(words, passed, made.args, made.args.length, judged, range);
  }

  private readCall({ func, args }: AstExprCall, part: ReadPart): void {
    const called = keyRead(func);
    if (called === undefined || !(func instanceof AstExprIndexName || func instanceof AstExprIndexExpr)) return;
    const form = func instanceof AstExprIndexName && func.op === ":" ? "colon" : "dot";
    const range = rangeIn(part, func.location);
    const counts = this.countsOf(func.expr, called, part.locals);
    const words = { called, form } as const;
    if (counts) {
      const { takesSelf } = counts;
      const writesSelf = form === "dot" && takesSelf && args[0] !== undefined && this.isSame(func.expr, args[0], part);
      this.count({ ...words, takesSelf, writesSelf }, counts, args, args.length + (form === "colon" ? 1 : 0), range, range);
    } else if (form === "colon") {
      const mayTake = this.definitions.countsNamed(called);
      if (mayTake.length > 0 && mayTake.every(({ takesSelf }) => takesSelf)) this.add({ ...words, takesSelf: true, writesSelf: false, judged: range, isReported: false, mayTake });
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
      this.warnings.push({ range, report: countReport(words, { needed: most ?? least, isTooFew }, given) });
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
