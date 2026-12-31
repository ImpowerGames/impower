import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { readAlpha, readColor } from "../../syntax/color";
import { setStructField } from "../../../program/StructDefinition";
import { isSafeCssEasing } from "../../syntax/contextEntries";
import { TEXT_EFFECT_FIELDS, TEXT_EFFECT_KEYFRAME_FIELDS, TIMELINE_TIMING_FIELDS } from "../../syntax/textEffectFields";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type {
  TextEffectColor,
  TextEffectLength,
  TextEffectLengthUnit,
  TextEffectTranslate,
} from "../../types/textEffectTypes";
import type { LowerContext } from "../context";
import { NUMBER_TEXT } from "../define/configDefineEval";
import { ValueCheck } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Expression/ValueCheck";
import { ConfigConstant, ConfigVariable } from "../define/defineScalars";
import type { SourceSpan, StructSource } from "../define/structSource";
import { buildDebugMetadata, makeSource } from "../weave/debugMetadata";
import diagnostics from "./validateTextEffectBody.diagnostics.ts";

const DIRECTIONS: ReadonlySet<string> = new Set([
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
]);

const FILLS: ReadonlySet<string> = new Set([
  "none",
  "forwards",
  "backwards",
  "both",
  "auto",
]);

// value-level: an already-read string value, holding zero without a unit
const ZERO_NUMBER = /^-?(?:0+(?:\.0+)?|\.0+)$/;

// value-level: an already-read length token matching UnitValue number syntax with its unit
const LENGTH_TOKEN = /^(-?(?:\d*\.)?\d+)(em|%|px)$/i;

// value-level: an already-read angle token matching UnitValue number syntax with its unit
const ANGLE_TOKEN = /^(-?(?:\d*\.)?\d+)(deg|turn)$/i;

// value-level: an already-read time token matching UnitValue number syntax with its unit
const TIME_TOKEN = /^(-?(?:\d*\.)?\d+)(ms|s)$/i;

// value-level: an already-read colour string with optional `/ alpha` suffix
const COLOR_WITH_ALPHA = /^(.+?)\s*\/\s*(.+)$/;

type BuiltinColors = Record<string, { value?: unknown }> | undefined;
type PushReport = (problem: Reported, span: SourceSpan | undefined) => void;

const literalOnly = (field: string): Reported => report(diagnostics["variable-in-text-effect"], { field });

function readLibraryConstants(
  holder: Record<string, unknown>,
  source: StructSource | undefined,
  fallback: SourceSpan,
  ctx: LowerContext,
  checks: ValueCheck[],
): void {
  for (const [key, value] of Object.entries(holder)) {
    if (!(value instanceof ConfigConstant)) continue;
    const { from, to } = source?.values.get(key) ?? fallback;
    const at = buildDebugMetadata(from, to, ctx);
    checks.push(new ValueCheck(() => (value.isRead ? null : literalOnly(key)), at, value.expression));
    setStructField(holder, key, value.value);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof ConfigVariable)
  );
}

function parseLengthToken(token: string): TextEffectLength | undefined {
  // value-level: an already-read token from a translate string
  if (ZERO_NUMBER.test(token)) {
    return { value: 0, unit: "px" };
  }
  // value-level: an already-read token from a translate string
  const match = LENGTH_TOKEN.exec(token);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  return {
    value: value === 0 ? 0 : value,
    unit: match[2]!.toLowerCase() as TextEffectLengthUnit,
  };
}

function parseTranslate(value: unknown): TextEffectTranslate | undefined {
  if (typeof value === "number") {
    if (value === 0) {
      return { x: { value: 0, unit: "px" }, y: { value: 0, unit: "px" } };
    }
    return undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: whitespace-separated x [y] tokens inside an already-read translate string
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 1 && parts.length !== 2) return undefined;
  const x = parseLengthToken(parts[0]!);
  if (!x) return undefined;
  const y = parts.length === 2 ? parseLengthToken(parts[1]!) : { value: 0, unit: "px" as const };
  if (!y) return undefined;
  return { x, y };
}

function parseRotate(value: unknown): number | undefined {
  if (typeof value === "number") {
    return value === 0 ? 0 : undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: an already-read angle value
  if (ZERO_NUMBER.test(trimmed)) return 0;
  // value-level: an already-read angle value
  const match = ANGLE_TOKEN.exec(trimmed);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const degrees = match[2]!.toLowerCase() === "turn" ? amount * 360 : amount;
  return degrees === 0 ? 0 : degrees;
}

function parseScale(value: unknown): [number, number] | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return undefined;
    return [value, value];
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: whitespace-separated sx [sy] numbers inside an already-read scale string
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 1 && parts.length !== 2) return undefined;
  const nums: number[] = [];
  for (const part of parts) {
    // value-level: an already-read numeric token inside a scale string
    if (!NUMBER_TEXT.test(part)) return undefined;
    const n = Number(part);
    if (!Number.isFinite(n)) return undefined;
    nums.push(n);
  }
  return nums.length === 1 ? [nums[0]!, nums[0]!] : [nums[0]!, nums[1]!];
}

function parseOpacity(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value < 0 || value > 1) return undefined;
  return value;
}

function lookupColorToken(
  token: string,
  builtinColors: BuiltinColors,
): TextEffectColor | undefined {
  const builtin =
    builtinColors && Object.hasOwn(builtinColors, token)
      ? builtinColors[token]?.value
      : undefined;
  const candidate = typeof builtin === "string" ? builtin : token;
  const parsed = readColor(candidate);
  if (parsed?.kind !== "color") return undefined;
  return [parsed.color[0], parsed.color[1], parsed.color[2], parsed.color[3]];
}

function parseColor(value: unknown, builtinColors: BuiltinColors): TextEffectColor | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: check whether an already-read colour string is a functional call
  if (!trimmed.includes("(")) {
    // value-level: optional `/ alpha` suffix on a non-functional colour string
    const slash = COLOR_WITH_ALPHA.exec(trimmed);
    if (slash) {
      const base = lookupColorToken(slash[1]!.trim(), builtinColors);
      const alpha = readAlpha(slash[2]!.trim());
      if (!base || alpha === undefined) return undefined;
      return [base[0], base[1], base[2], alpha];
    }
  }
  return lookupColorToken(trimmed, builtinColors);
}

function parseTimeSeconds(value: unknown, allowNegative: boolean): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return undefined;
    if (!allowNegative && value < 0) return undefined;
    return value === 0 ? 0 : value;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: an already-read time token
  const match = TIME_TOKEN.exec(trimmed);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const seconds = match[2]!.toLowerCase() === "ms" ? amount / 1000 : amount;
  if (!allowNegative && seconds < 0) return undefined;
  return seconds === 0 ? 0 : seconds;
}

function validateKeyframeField(
  entry: Record<string, unknown>,
  key: string,
  value: unknown,
  builtinColors: BuiltinColors,
): Reported | undefined {
  if (!TEXT_EFFECT_KEYFRAME_FIELDS.has(key)) {
    return report(diagnostics["unknown-text-effect-keyframe-field"], { field: key });
  }
  if (value instanceof ConfigVariable) {
    return literalOnly(key);
  }
  if (key === "translate") {
    const parsed = parseTranslate(value);
    if (!parsed) {
      return report(diagnostics["invalid-text-effect-translate"]);
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "rotate") {
    const parsed = parseRotate(value);
    if (parsed === undefined) {
      return report(diagnostics["invalid-text-effect-rotate"]);
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "scale") {
    const parsed = parseScale(value);
    if (!parsed) {
      return report(diagnostics["invalid-text-effect-scale"]);
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "opacity") {
    const parsed = parseOpacity(value);
    if (parsed === undefined) {
      return report(diagnostics["invalid-text-effect-opacity"]);
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "color") {
    const parsed = parseColor(value, builtinColors);
    if (!parsed) {
      return report(diagnostics["invalid-text-effect-color"]);
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "offset") {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
      ? undefined
      : report(diagnostics["invalid-text-effect-offset"]);
  }
  return typeof value === "string" && isSafeCssEasing(value)
    ? undefined
    : report(diagnostics["invalid-text-effect-easing"]);
}

function validateKeyframeEntry(
  entry: Record<string, unknown>,
  entrySource: StructSource | undefined,
  itemSpan: SourceSpan | undefined,
  builtinColors: BuiltinColors,
  push: PushReport,
): void {
  for (const [key, value] of Object.entries(entry)) {
    const problem = validateKeyframeField(entry, key, value, builtinColors);
    if (!problem) continue;
    const span = TEXT_EFFECT_KEYFRAME_FIELDS.has(key)
      ? (entrySource?.values.get(key) ?? entrySource?.keys.get(key) ?? itemSpan)
      : (entrySource?.keys.get(key) ?? itemSpan);
    push(problem, span);
    delete entry[key];
  }
}

function validateKeyframes(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  sources: WeakMap<object, StructSource>,
  builtinColors: BuiltinColors,
  push: PushReport,
): void {
  const rawKeyframes = body["keyframes"];
  if (!Array.isArray(rawKeyframes)) {
    push(
      report(diagnostics["unlisted-text-effect-keyframes"]),
      source?.values.get("keyframes") ?? source?.keys.get("keyframes"),
    );
    delete body["keyframes"];
    return;
  }
  const listSource = sources.get(rawKeyframes);
  const lowered: Record<string, unknown>[] = [];
  for (let i = 0; i < rawKeyframes.length; i += 1) {
    const entry = rawKeyframes[i];
    if (!isPlainObject(entry)) {
      push(
        report(diagnostics["unbraced-text-effect-keyframe"]),
        listSource?.items[i] ?? source?.keys.get("keyframes"),
      );
      continue;
    }
    validateKeyframeEntry(entry, sources.get(entry), listSource?.items[i], builtinColors, push);
    lowered.push(entry);
  }
  body["keyframes"] = lowered;
}

function validateTimingField(
  timing: Record<string, unknown>,
  key: string,
  value: unknown,
): Reported | undefined {
  if (!TIMELINE_TIMING_FIELDS.has(key)) {
    return report(diagnostics["unknown-text-effect-timing-field"], { field: key });
  }
  if (value instanceof ConfigVariable) {
    return literalOnly(key);
  }
  if (key === "duration" || key === "stagger_delay") {
    const parsed = parseTimeSeconds(value, false);
    if (parsed === undefined) {
      return report(diagnostics["invalid-text-effect-duration"], { field: key });
    }
    timing[key] = parsed;
    return undefined;
  }
  if (key === "delay") {
    const parsed = parseTimeSeconds(value, true);
    if (parsed === undefined) {
      return report(diagnostics["invalid-text-effect-delay"]);
    }
    timing[key] = parsed;
    return undefined;
  }
  if (key === "iterations") {
    return value === "infinite" ||
      (typeof value === "number" && Number.isFinite(value) && value >= 0)
      ? undefined
      : report(diagnostics["invalid-text-effect-iterations"]);
  }
  if (key === "direction") {
    return typeof value === "string" && DIRECTIONS.has(value)
      ? undefined
      : report(diagnostics["invalid-text-effect-direction"]);
  }
  if (key === "fill") {
    return typeof value === "string" && FILLS.has(value)
      ? undefined
      : report(diagnostics["invalid-text-effect-fill"]);
  }
  return typeof value === "string" && isSafeCssEasing(value)
    ? undefined
    : report(diagnostics["invalid-text-effect-easing"]);
}

function validateTiming(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  sources: WeakMap<object, StructSource>,
  push: PushReport,
): void {
  const timing = body["timing"];
  if (!isPlainObject(timing)) {
    push(
      report(diagnostics["unbraced-text-effect-timing"]),
      source?.values.get("timing") ?? source?.keys.get("timing"),
    );
    delete body["timing"];
    return;
  }
  const timingSource = sources.get(timing);
  for (const [key, value] of Object.entries(timing)) {
    const problem = validateTimingField(timing, key, value);
    if (!problem) continue;
    const span = TIMELINE_TIMING_FIELDS.has(key)
      ? (timingSource?.values.get(key) ?? timingSource?.keys.get(key) ?? source?.keys.get("timing"))
      : (timingSource?.keys.get(key) ?? source?.keys.get("timing"));
    push(problem, span);
    delete timing[key];
  }
}

export function validateAndLowerTextEffectBody(
  body: Record<string, unknown>,
  sources: WeakMap<object, StructSource>,
  fallback: SourceSpan,
  ctx: LowerContext,
  checks: ValueCheck[],
): InkDiagnostic[] {
  const found: InkDiagnostic[] = [];
  const source = sources.get(body);
  const builtinColors = ctx.config?.definitions?.builtins?.["color"] as BuiltinColors;
  const push: PushReport = (problem, span) => {
    const at = span ?? fallback;
    found.push({ report: problem, source: makeSource(at.from, at.to, ctx) });
  };
  const { keyframes, timing } = body;
  for (const keyframe of Array.isArray(keyframes) ? keyframes : []) {
    if (isPlainObject(keyframe)) readLibraryConstants(keyframe, sources.get(keyframe), fallback, ctx, checks);
  }
  if (isPlainObject(timing)) readLibraryConstants(timing, sources.get(timing), fallback, ctx, checks);
  for (const key of Object.keys(body)) {
    if (!TEXT_EFFECT_FIELDS.has(key)) {
      push(report(diagnostics["unknown-text-effect-field"], { field: key }), source?.keys.get(key));
      delete body[key];
    }
  }
  if ("keyframes" in body) {
    validateKeyframes(body, source, sources, builtinColors, push);
  }
  if ("timing" in body) {
    validateTiming(body, source, sources, push);
  }
  return found;
}
