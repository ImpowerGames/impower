import { ownEntry } from "../../../program/startingValueLiterals";
import type { DefineKeyword, OpenMark } from "../../types/definitionTypes";
import { ErrorType } from "../../types/Error";
import { lookupStdLibConstant } from "../../../program/stdlib/stdLibConstants";
import { BinaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/BinaryExpression";
import type { Expression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/Expression";
import { UnaryExpression } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/UnaryExpression";
import { DefinitionReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/DefinitionReference";
import { isStdLibNamespaceName } from "../../../program/stdlib/StdLibSignatures";
import { setStructField } from "../../../program/StructDefinition";
import type { VariableLookup } from "../../syntax/contextEntries";
import { type ConfigDefineKind, isPictureKind } from "../../syntax/defineSyntax";
import { isKeyframePosition } from "../../syntax/keyframePositions";
import { processLuauEscapes, stringLiteralValue, stripQuotes } from "../../syntax/literals";
import {
  MORPH_LITERAL_KEYS,
  MORPH_LITERAL_LIST_KEYS,
  settleMorphPoseStates,
  type MorphIssue,
} from "../../syntax/morphPoseStates";
import {
  type AstExpr,
  AstExprBinary,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprSparkdownInterpString,
  AstExprTypeAssertion,
  AstExprUnary,
  BinaryOp,
  binaryOpToString,
  QuoteStyle,
  UnaryOp,
  unaryOpToString,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerNamePath, type PathName, pathNames } from "../expression/lowerExpression";
import { rangeOf } from "../luau/luauAst";
import type { InkDiagnostic } from "../types";
import { reportStartupVarargs, varargsIn } from "../luau/startupVarargs";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";
import { ConfigConstant, ConfigVariable, contextValueToExpression, definitionRead } from "./defineScalars";
import { reportRepeatedFields } from "./repeatedFields";
import {
  mergeStyleField,
  placeStyleField,
  reportReorderedStyleBlocks,
} from "./repeatedStyleBlocks";
import {
  type HeaderEntry,
  KEYFRAMES_KEY,
  keyframesFromPositionKeys,
  type LooseEntry,
  newSource,
  recordOffsetEntries,
  reportIgnoredFields,
  type SourceSpan,
  type StructSource,
} from "./structSource";

export type ConfigValue =
  | { kind: "scalar"; expr: AstExpr; span: SourceSpan; reported: boolean }
  | {
      kind: "table";
      form: "block" | "table";
      fields: ConfigField[];
      openKeys?: OpenMark;
      span: SourceSpan;
      open: number;
      close: number;
    };

export type ConfigField =
  | {
      kind: "field";
      key: string;
      keySpan: SourceSpan;
      keyInBrackets?: true;
      declared?: SourceSpan;
      modifiersFrom?: number;
      typeTo?: number;
      line: SourceSpan;
      written?: string;
      lineBelow?: number;
      value: ConfigValue;
    }
  | { kind: "item"; line: SourceSpan; value: ConfigValue; misread?: true; number?: number }
  | {
      kind: "pending";
      key: string;
      keySpan: SourceSpan;
      keyInBrackets?: true;
      declared?: SourceSpan;
      modifiersFrom?: number;
      typeTo?: number;
      line: SourceSpan;
    };

export interface ConfigEvaluation {
  body: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  issues: MorphIssue[];
  variables: string[];
  values: ReadonlyMap<ConfigField, unknown>;
}

interface Evaluated {
  value: Record<string, unknown> | unknown[];
  headers: HeaderEntry[];
  hasArrayItems: boolean;
  loose: LooseEntry[];
}

type ScalarReading = "typed" | "style" | "literal";

interface ScalarOptions {
  reading: ScalarReading;
  literalKeys?: ReadonlySet<string>;
  literalListKeys?: ReadonlySet<string>;
  variables?: boolean;
  lookup?: VariableLookup;
  named?: string[];
  dropped?: ReadonlySet<ConfigField>;
}

interface EvaluateConfigContext {
  options: ScalarOptions;
  ctx: LowerContext;
  diagnostics: InkDiagnostic[] | undefined;
  keyword: DefineKeyword;
  sources: WeakMap<object, StructSource>;
  values: Map<ConfigField, unknown>;
}

const MATH = "math";

const UNREADABLE_VALUE = "Initial value must be a number, string, boolean, or reference";

export const GLOBAL_NUMBERS: ReadonlyMap<string, number> = new Map([
  ["Infinity", Infinity],
  ["NaN", NaN],
]);

// value-level: an already-read string value, holding only a number
export const NUMBER_TEXT = /^[-+]?(?:\d+(?:[.]\d*)?|[.]\d+)(?:[eE][-+]?\d+)?$/;

export function evaluateConfigDefine(
  fields: ConfigField[],
  kind: ConfigDefineKind,
  ctx: LowerContext,
  {
    variables = false,
    lookup,
    diagnostics,
    keyword = "define",
    dropped,
  }: {
    variables?: boolean;
    lookup?: VariableLookup;
    diagnostics?: InkDiagnostic[];
    keyword?: DefineKeyword;
    dropped?: ReadonlySet<ConfigField>;
  } = {},
): ConfigEvaluation {
  const sources = new WeakMap<object, StructSource>();
  const named: string[] = [];
  const values = new Map<ConfigField, unknown>();
  const defaults = ctx.config?.builtinDefault?.(kind);
  const evaluated = evaluate(
    fields,
    {
      options: { ...scalarOptions(kind), variables, lookup, named, dropped },
      ctx,
      diagnostics,
      keyword,
      sources,
      values,
    },
    "",
    defaults,
  );
  const body = Array.isArray(evaluated.value) ? { ...evaluated.value } : evaluated.value;
  if (body !== evaluated.value) sources.set(body, newSource());
  if (diagnostics) {
    if (kind === "style") reportReorderedStyleBlocks(fields, body, dropped, ctx, diagnostics);
    else reportRepeatedFields(fields, kind, dropped, ctx, diagnostics);
  }
  const issues = kind === "morph" ? settleMorphPoseStates(body, sources) : [];
  return { body, sources, issues, variables: named, values };
}

export function scalarText(expr: AstExpr, ctx: LowerContext): string | null {
  const range = rangeOf(expr.location, ctx);
  const text = ctx.read(range.from, range.to);
  if (expr instanceof AstExprConstantString) {
    return expr.quoteStyle === QuoteStyle.QuotedRaw
      ? stringLiteralValue(text, true)
      : processLuauEscapes(stripQuotes(text));
  }
  if (expr instanceof AstExprSparkdownInterpString) return processLuauEscapes(stripQuotes(text));
  return null;
}

export function constantNumber(expr: AstExpr): number | null {
  if (expr instanceof AstExprConstantNumber) return expr.malformed ? null : expr.value;
  if (expr instanceof AstExprGroup) return constantNumber(expr.expr);
  if (expr instanceof AstExprGlobal) return GLOBAL_NUMBERS.get(expr.name) ?? null;
  if (expr instanceof AstExprIndexName) {
    return expr.op === "." && expr.expr instanceof AstExprGlobal && expr.expr.name === MATH
      ? mathConstant(expr.index)
      : null;
  }
  if (expr instanceof AstExprUnary) {
    const operand = expr.op === UnaryOp.Minus ? constantNumber(expr.expr) : null;
    return operand === null ? null : -operand;
  }
  if (!(expr instanceof AstExprBinary)) return null;
  const left = constantNumber(expr.left);
  const right = left === null ? null : constantNumber(expr.right);
  if (left === null || right === null) return null;
  switch (expr.op) {
    case BinaryOp.Add:
      return left + right;
    case BinaryOp.Sub:
      return left - right;
    case BinaryOp.Mul:
      return left * right;
    case BinaryOp.Div:
      return left / right;
    case BinaryOp.FloorDiv:
      return Math.floor(left / right);
    case BinaryOp.Mod:
      return left - Math.floor(left / right) * right;
    case BinaryOp.Pow:
      return left ** right;
    default:
      return null;
  }
}

function scalarOptions(kind: ConfigDefineKind): ScalarOptions {
  if (kind === "style") return { reading: "style" };
  if (kind === "morph") {
    return {
      reading: "typed",
      literalKeys: MORPH_LITERAL_KEYS,
      literalListKeys: MORPH_LITERAL_LIST_KEYS,
    };
  }
  return { reading: "typed" };
}

function typedText(text: string, reading: ScalarReading, fallback: unknown): string | number {
  if (reading !== "typed" || (fallback !== undefined && typeof fallback !== "number")) return text;
  // value-level: an already-read string value, holding only a number
  return NUMBER_TEXT.test(text) ? Number(text) : text;
}

function defaultAt(defaults: unknown, key: string): unknown {
  return typeof defaults === "object" && defaults !== null && !Array.isArray(defaults)
    ? ownEntry(defaults as Record<string, unknown>, key)
    : undefined;
}

function defaultItem(defaults: unknown): unknown {
  return Array.isArray(defaults) ? defaults[0] : undefined;
}

function readScalar(
  expr: AstExpr,
  reading: ScalarReading,
  ctx: LowerContext,
  fallback: unknown,
): unknown {
  const text = scalarText(expr, ctx);
  if (text !== null) return typedText(text, reading, fallback);
  const range = rangeOf(expr.location, ctx);
  const source = ctx.read(range.from, range.to).trim();
  if (reading === "literal") return source;
  if (expr instanceof AstExprConstantBool) return expr.value;
  if (expr instanceof AstExprConstantNumber && expr.malformed) return source;
  if (reading === "style") {
    if (isSignedNumberLiteral(expr)) return source;
  } else {
    const number = constantNumber(expr);
    if (number !== null) return number;
  }
  return undefined;
}

const writtenPath = (names: readonly PathName[]): string => names.map(({ name }) => name).join(".");

function libraryConstant(expr: AstExpr): string | number | boolean | undefined {
  const names = pathNames(expr);
  return names && names.length > 1 ? lookupStdLibConstant(writtenPath(names)) : undefined;
}

function libraryConstantsIn(expr: AstExpr): string[] {
  if (libraryConstant(expr) !== undefined) return [writtenPath(pathNames(expr)!)];
  if (expr instanceof AstExprBinary) return [...libraryConstantsIn(expr.left), ...libraryConstantsIn(expr.right)];
  return expr instanceof AstExprGroup || expr instanceof AstExprUnary ? libraryConstantsIn(expr.expr) : [];
}

function isSignedNumberLiteral(expr: AstExpr): boolean {
  const literal = expr instanceof AstExprUnary && expr.op === UnaryOp.Minus ? expr.expr : expr;
  return literal instanceof AstExprConstantNumber && !literal.malformed;
}

function mathConstant(name: string): number | null {
  const value = lookupStdLibConstant(`${MATH}.${name}`);
  return typeof value === "number" ? value : null;
}

function readName(
  names: PathName[],
  expr: AstExpr,
  reading: ScalarReading,
  fallback: unknown,
  { options, ctx }: EvaluateConfigContext,
): unknown {
  const written = writtenPath(names);
  options.named?.push(written);
  const reference = names.length === 2 ? { $type: names[0]!.name, $name: names[1]!.name } : undefined;
  if (options.variables) {
    if (reference && isPictureKind(reference.$type)) return reference;
    const expression = definitionRead(lowerNamePath(names, expr.location, ctx));
    const { from, to } = rangeOf(expr.location, ctx);
    if (names.length > 1) expression.valueRange = buildDebugMetadata(from, to, ctx);
    if (expression instanceof DefinitionReference && isStdLibNamespaceName(names[0]!.name)) {
      expression.libraryRefusal = UNREADABLE_VALUE;
    }
    return new ConfigVariable(expression);
  }
  const value = options.lookup?.(written);
  if (value === undefined) return reference;
  if (value === null) return undefined;
  return typeof value === "string" ? typedText(value, reading, fallback) : value;
}

function constantExpression(expr: AstExpr, ctx: LowerContext): Expression {
  if (libraryConstant(expr) !== undefined) return lowerNamePath(pathNames(expr)!, expr.location, ctx);
  if (expr instanceof AstExprGroup) return constantExpression(expr.expr, ctx);
  if (expr instanceof AstExprUnary) {
    return UnaryExpression.WithInner(constantExpression(expr.expr, ctx), unaryOpToString(expr.op));
  }
  if (expr instanceof AstExprBinary) {
    const [left, right] = [constantExpression(expr.left, ctx), constantExpression(expr.right, ctx)];
    return new BinaryExpression(left, right, binaryOpToString(expr.op));
  }
  return contextValueToExpression(constantNumber(expr));
}

function readLibraryConstant(
  expr: AstExpr,
  value: string | number | boolean,
  libraryNames: readonly string[],
  { options, ctx }: EvaluateConfigContext,
): { ok: true; value: unknown } | { ok: false; name: string } {
  options.named?.push(...libraryNames);
  if (options.variables) return { ok: true, value: new ConfigConstant(constantExpression(expr, ctx), value) };
  const hidden = libraryNames.find((name) => options.lookup?.(name) === null);
  return hidden === undefined ? { ok: true, value } : { ok: false, name: hidden };
}

function keyframeOffset(key: string): number | null {
  if (!isKeyframePosition(key)) return null;
  if (key === "from") return 0;
  if (key === "to") return 1;
  return Number(key.slice(0, -1)) / 100;
}

const nilRefusal = (keyword: DefineKeyword): string =>
  `\`nil\` does not clear a property here. Leave the property out, so that it ${keyword === "override" ? "keeps the value it has" : "has the value it inherits"}.`;

export const isNil = (expr: AstExpr): boolean =>
  expr instanceof AstExprConstantNil || ((expr instanceof AstExprGroup || expr instanceof AstExprTypeAssertion) && isNil(expr.expr));

function reportUnreadableConfigValue(
  value: { expr: AstExpr; span: SourceSpan; reported: boolean },
  evalCtx: EvaluateConfigContext,
): void {
  if (value.reported) return;
  if (varargsIn(value.expr).length > 0) {
    reportStartupVarargs(evalCtx.keyword, [value.expr], {
      ...evalCtx.ctx,
      diagnostics: evalCtx.diagnostics,
    });
    return;
  }
  evalCtx.diagnostics?.push({
    message: isNil(value.expr) ? nilRefusal(evalCtx.keyword) : UNREADABLE_VALUE,
    severity: ErrorType.Error,
    source: makeSource(value.span.from, value.span.to, evalCtx.ctx),
  });
}

function evaluateScalarConfigValue(
  value: Extract<ConfigValue, { kind: "scalar" }>,
  reading: ScalarReading,
  fallback: unknown,
  evalCtx: EvaluateConfigContext,
): { ok: true; value: unknown } | { ok: false; name?: string } {
  const { expr } = value;
  if (reading !== "literal") {
    const number = reading === "typed" ? constantNumber(expr) : null;
    const constant = number ?? libraryConstant(expr);
    const libraryNames = constant === undefined ? [] : libraryConstantsIn(expr);
    if (constant !== undefined && libraryNames.length > 0) {
      return readLibraryConstant(expr, constant, libraryNames, evalCtx);
    }
    const names = number === null ? pathNames(expr) : null;
    if (names) {
      const read = readName(names, expr, reading, fallback, evalCtx);
      return read !== undefined ? { ok: true, value: read } : { ok: false, name: writtenPath(names) };
    }
  }
  const scalar = readScalar(expr, reading, evalCtx.ctx, fallback);
  if (scalar === undefined) {
    reportUnreadableConfigValue(value, evalCtx);
    return { ok: false };
  }
  return { ok: true, value: scalar };
}

function evaluateItemField(
  field: Extract<ConfigField, { kind: "item" }>,
  arr: unknown[],
  source: StructSource,
  literalItems: boolean,
  defaults: unknown,
  evalCtx: EvaluateConfigContext,
): boolean {
  if (field.value.kind === "table") {
    arr.push(evaluate(field.value.fields, evalCtx, "", defaultItem(defaults), field.line).value);
    source.items.push(field.line);
    source.itemValues.push(null);
    return true;
  }
  const reading = literalItems ? "literal" : evalCtx.options.reading;
  const resolved = evaluateScalarConfigValue(field.value, reading, defaultItem(defaults), evalCtx);
  if (!resolved.ok) {
    const { name } = resolved;
    if (name !== undefined) (source.unresolvedItems ??= []).push({ name, span: field.line });
    return name !== undefined;
  }
  arr.push(resolved.value);
  source.items.push(field.line);
  source.itemValues.push(field.value.span);
  return true;
}

function evaluateNamedField(
  field: Extract<ConfigField, { kind: "field" }>,
  state: {
    obj: Record<string, unknown>;
    headers: HeaderEntry[];
    loose: LooseEntry[];
    source: StructSource;
  },
  defaults: unknown,
  evalCtx: EvaluateConfigContext,
): void {
  const { key, keySpan, line } = field;
  const { obj, headers, loose, source } = state;
  if (field.value.kind === "table") {
    const sub = evaluate(field.value.fields, evalCtx, key, defaultAt(defaults, key), line);
    const keyed =
      key === KEYFRAMES_KEY
        ? keyframesFromPositionKeys(
            sub.headers,
            sub.hasArrayItems,
            sub.loose,
            sub.value,
            evalCtx.ctx,
            evalCtx.diagnostics,
            evalCtx.sources,
          )
        : null;
    if (evalCtx.options.reading === "style") {
      mergeStyleField(obj, key, keyed ?? sub.value, evalCtx.sources);
    } else {
      setStructField(obj, key, keyed ?? sub.value);
    }
    evalCtx.values.set(field, keyed ?? sub.value);
    headers.push({
      key,
      node: line,
      keyNode: keySpan,
      offset: keyframeOffset(key),
      value: obj[key],
    });
    source.keys.set(key, keySpan);
    source.lines.set(key, line);
    return;
  }
  const reading = evalCtx.options.literalKeys?.has(key) ? "literal" : evalCtx.options.reading;
  const resolved = evaluateScalarConfigValue(
    field.value,
    reading,
    defaultAt(defaults, key),
    evalCtx,
  );
  if (!resolved.ok && resolved.name === undefined) return;
  if (resolved.ok) {
    const place = evalCtx.options.reading === "style" ? placeStyleField : setStructField;
    place(obj, key, resolved.value);
    evalCtx.values.set(field, resolved.value);
  } else {
    (source.unresolved ??= new Map()).set(key, resolved.name!);
  }
  source.keys.set(key, keySpan);
  source.lines.set(key, line);
  source.values.set(key, field.value.span);
  loose.push({ key, keySpan, span: line });
}

function evaluate(
  fields: ConfigField[],
  evalCtx: EvaluateConfigContext,
  containerKey: string,
  defaults: unknown,
  containerLine?: SourceSpan,
): Evaluated {
  const obj: Record<string, unknown> = {};
  const headers: HeaderEntry[] = [];
  const loose: LooseEntry[] = [];
  const source = newSource(containerLine);
  const literalItems = evalCtx.options.literalListKeys?.has(containerKey) ?? false;
  const keyed = fields.some((field) => field.kind !== "item");
  let arr: unknown[] | null = null;
  for (const field of fields) {
    if (field.kind === "pending") (source.unread ??= []).push({ key: field.key, span: field.line });
    if (field.kind === "pending" || evalCtx.options.dropped?.has(field)) continue;
    if (field.kind === "item") {
      if (field.misread) (source.unread ??= []).push({ span: field.line });
      if (keyed && field.misread) continue;
      const items: unknown[] = arr ?? [];
      const listed = evaluateItemField(field, items, source, literalItems, defaults, evalCtx);
      if (listed || !keyed) arr = items;
    } else {
      evaluateNamedField(field, { obj, headers, loose, source }, defaults, evalCtx);
    }
  }
  const value = arr ?? obj;
  const read = { value, headers, hasArrayItems: arr !== null, loose };
  recordOffsetEntries(source, read);
  evalCtx.sources.set(value, source);
  reportIgnoredFields(containerKey, read, source, evalCtx.ctx, evalCtx.diagnostics);
  return read;
}
