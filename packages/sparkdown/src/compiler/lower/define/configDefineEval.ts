import { ownEntry } from "../../../program/startingValueLiterals";
import type { DefineKeyword } from "../../types/definitionTypes";
import { ErrorType } from "../../types/Error";
import { lookupStdLibConstant } from "../../../program/stdlib/stdLibConstants";
import { setStructField } from "../../../program/StructDefinition";
import { VariableReference } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableReference";
import type { VariableLookup } from "../../syntax/contextEntries";
import { type ConfigDefineKind, hasTypedValueCheck } from "../../syntax/defineSyntax";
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
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprGroup,
  AstExprIndexName,
  AstExprSparkdownInterpString,
  AstExprUnary,
  BinaryOp,
  QuoteStyle,
  UnaryOp,
} from "../../typecheck/luau/Ast";
import type { LowerContext } from "../context";
import { lowerNamePath, type PathName, pathNames } from "../expression/lowerExpression";
import { rangeOf } from "../luau/luauAst";
import type { InkDiagnostic } from "../types";
import { reportStartupVarargs, varargsIn } from "../luau/startupVarargs";
import { makeSource } from "../weave/debugMetadata";
import { ConfigVariable } from "./defineScalars";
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
      openKeys?: true;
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
  | { kind: "item"; line: SourceSpan; value: ConfigValue; misread?: true }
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

export type ValueReferences = ReadonlyMap<unknown, VariableReference>;

export interface ConfigEvaluation {
  body: Record<string, unknown>;
  sources: WeakMap<object, StructSource>;
  issues: MorphIssue[];
  variables: string[];
  references: ValueReferences;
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
  references: Map<unknown, VariableReference>;
  values: Map<ConfigField, unknown>;
}

const MATH = "math";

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
  const references = new Map<unknown, VariableReference>();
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
      references,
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
  return { body, sources, issues, variables: named, references, values };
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
  const path = pathNames(expr);
  if (path?.length === 2 && (reading === "style" || path[0]!.name !== MATH)) {
    return { $type: path[0]!.name, $name: path[1]!.name };
  }
  return undefined;
}

function isSignedNumberLiteral(expr: AstExpr): boolean {
  const literal = expr instanceof AstExprUnary && expr.op === UnaryOp.Minus ? expr.expr : expr;
  return literal instanceof AstExprConstantNumber && !literal.malformed;
}

function mathConstant(name: string): number | null {
  const value = lookupStdLibConstant(`${MATH}.${name}`);
  return typeof value === "number" ? value : null;
}

function variableLiteral(
  name: PathName[],
  reading: ScalarReading,
  options: ScalarOptions,
  fallback: unknown,
): unknown {
  const value = options.lookup?.(name[0]!.name);
  if (value === null || value === undefined) return undefined;
  return typeof value === "string" ? typedText(value, reading, fallback) : value;
}

function variableName(expr: AstExpr, reading: ScalarReading) {
  if (reading === "literal" || (reading === "typed" && constantNumber(expr) !== null)) return null;
  const path = pathNames(expr);
  return path?.length === 1 ? path : null;
}

function keyframeOffset(key: string): number | null {
  if (!isKeyframePosition(key)) return null;
  if (key === "from") return 0;
  if (key === "to") return 1;
  return Number(key.slice(0, -1)) / 100;
}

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
  const message =
    (pathNames(value.expr)?.length ?? 0) > 2
      ? "Property cannot reference another property."
      : "Initial value must be a number, string, boolean, or reference";
  evalCtx.diagnostics?.push({
    message,
    severity: ErrorType.Error,
    source: makeSource(value.span.from, value.span.to, evalCtx.ctx),
  });
}

function evaluateScalarConfigValue(
  value: Extract<ConfigValue, { kind: "scalar" }>,
  reading: ScalarReading,
  fallback: unknown,
  evalCtx: EvaluateConfigContext,
): { ok: true; value: unknown } | { ok: false } {
  const { options, ctx } = evalCtx;
  const name = variableName(value.expr, reading);
  if (name) {
    options.named?.push(name[0]!.name);
    const known = options.variables
      ? new ConfigVariable(lowerNamePath(name, value.expr.location, ctx))
      : variableLiteral(name, reading, options, fallback);
    return known !== undefined ? { ok: true, value: known } : { ok: false };
  }
  const scalar = readScalar(value.expr, reading, ctx, fallback);
  if (scalar === undefined) {
    reportUnreadableConfigValue(value, evalCtx);
    return { ok: false };
  }
  const path = options.variables && typeof scalar === "object" ? pathNames(value.expr) : null;
  if (path && !hasTypedValueCheck(path[0]!.name)) {
    const reference = lowerNamePath(path, value.expr.location, ctx);
    if (reference instanceof VariableReference) evalCtx.references.set(scalar, reference);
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
  const name = variableName(field.value.expr, reading);
  const resolved = evaluateScalarConfigValue(field.value, reading, defaultItem(defaults), evalCtx);
  if (!resolved.ok) {
    if (name) (source.unresolvedItems ??= []).push({ name: name[0]!.name, span: field.line });
    return name !== null;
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
  const name = variableName(field.value.expr, reading);
  const resolved = evaluateScalarConfigValue(
    field.value,
    reading,
    defaultAt(defaults, key),
    evalCtx,
  );
  if (!resolved.ok && !name) return;
  if (resolved.ok) {
    const place = evalCtx.options.reading === "style" ? placeStyleField : setStructField;
    place(obj, key, resolved.value);
    evalCtx.values.set(field, resolved.value);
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
