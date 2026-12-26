import { takesTimeMessage } from "../../diagnostics/messageFormatting";
import { ErrorType } from "../../types/Error";
import { readAlpha, readColor } from "../../syntax/color";
import { setStructField } from "../../../program/StructDefinition";
import { isSafeCssEasing } from "../../syntax/contextEntries";
import { TEXT_EFFECT_KEYFRAME_FIELDS, TIMELINE_TIMING_FIELDS } from "../../syntax/textEffectFields";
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

const TOP_LEVEL_FIELDS: ReadonlySet<string> = new Set(["keyframes", "timing"]);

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
type ReportFn = (message: string, span: SourceSpan | undefined) => void;

const literalOnly = (key: string): string =>
  `\`${key}\` in a \`texteffect\` must be a literal value (variables are not supported).`;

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
): string | undefined {
  if (!TEXT_EFFECT_KEYFRAME_FIELDS.has(key)) {
    return `\`${key}\` is not a \`texteffect\` keyframe property. A keyframe sets \`translate\`, \`rotate\`, \`scale\`, \`opacity\`, \`color\`, \`offset\` and \`easing\`.`;
  }
  if (value instanceof ConfigVariable) {
    return literalOnly(key);
  }
  if (key === "translate") {
    const parsed = parseTranslate(value);
    if (!parsed) {
      return '`translate` takes one or two lengths in `em`, `%` or `px` (e.g. `translate = "0 -15%"`).';
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "rotate") {
    const parsed = parseRotate(value);
    if (parsed === undefined) {
      return '`rotate` takes an angle in `deg` or `turn` (e.g. `rotate = "-6deg"`).';
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "scale") {
    const parsed = parseScale(value);
    if (!parsed) {
      return '`scale` takes one or two plain numbers (e.g. `scale = 1.2` or `scale = "1.2 0.8"`).';
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "opacity") {
    const parsed = parseOpacity(value);
    if (parsed === undefined) {
      return "`opacity` takes a number from 0 to 1 (e.g. `opacity = 0.5`).";
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "color") {
    const parsed = parseColor(value, builtinColors);
    if (!parsed) {
      return '`color` takes a colour as `text-color` does (e.g. `color = "#ff8000"` or `color = "red"`).';
    }
    entry[key] = parsed;
    return undefined;
  }
  if (key === "offset") {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
      ? undefined
      : "`offset` takes a number from 0 to 1.";
  }
  return typeof value === "string" && isSafeCssEasing(value)
    ? undefined
    : "`easing` takes an easing name or function string.";
}

function validateKeyframeEntry(
  entry: Record<string, unknown>,
  entrySource: StructSource | undefined,
  itemSpan: SourceSpan | undefined,
  builtinColors: BuiltinColors,
  report: ReportFn,
): void {
  for (const [key, value] of Object.entries(entry)) {
    const error = validateKeyframeField(entry, key, value, builtinColors);
    if (!error) continue;
    const span = TEXT_EFFECT_KEYFRAME_FIELDS.has(key)
      ? (entrySource?.values.get(key) ?? entrySource?.keys.get(key) ?? itemSpan)
      : (entrySource?.keys.get(key) ?? itemSpan);
    report(error, span);
    delete entry[key];
  }
}

function validateKeyframes(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  sources: WeakMap<object, StructSource>,
  builtinColors: BuiltinColors,
  report: ReportFn,
): void {
  const rawKeyframes = body["keyframes"];
  if (!Array.isArray(rawKeyframes)) {
    report(
      "`keyframes` must be a block of keyframe entries.",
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
      report(
        "Each keyframe entry must be a `{ … }` block.",
        listSource?.items[i] ?? source?.keys.get("keyframes"),
      );
      continue;
    }
    validateKeyframeEntry(entry, sources.get(entry), listSource?.items[i], builtinColors, report);
    lowered.push(entry);
  }
  body["keyframes"] = lowered;
}

function validateTimingField(
  timing: Record<string, unknown>,
  key: string,
  value: unknown,
): string | undefined {
  if (!TIMELINE_TIMING_FIELDS.has(key)) {
    return `\`${key}\` is not a \`texteffect\` timing field. \`timing\` takes \`duration\`, \`delay\`, \`easing\`, \`iterations\`, \`direction\`, \`fill\` and \`stagger_delay\`.`;
  }
  if (value instanceof ConfigVariable) {
    return literalOnly(key);
  }
  if (key === "duration" || key === "stagger_delay") {
    const parsed = parseTimeSeconds(value, false);
    if (parsed === undefined) {
      return `\`${key}\` takes a non-negative time in seconds or \`ms\`/\`s\` (e.g. \`${key} = 0.06\`).`;
    }
    timing[key] = parsed;
    return undefined;
  }
  if (key === "delay") {
    const parsed = parseTimeSeconds(value, true);
    if (parsed === undefined) {
      return takesTimeMessage(key, "0");
    }
    timing[key] = parsed;
    return undefined;
  }
  if (key === "iterations") {
    return value === "infinite" ||
      (typeof value === "number" && Number.isFinite(value) && value >= 0)
      ? undefined
      : '`iterations` takes a non-negative number or `"infinite"`.';
  }
  if (key === "direction") {
    return typeof value === "string" && DIRECTIONS.has(value)
      ? undefined
      : '`direction` takes `"normal"`, `"reverse"`, `"alternate"` or `"alternate-reverse"`.';
  }
  if (key === "fill") {
    return typeof value === "string" && FILLS.has(value)
      ? undefined
      : '`fill` takes `"none"`, `"forwards"`, `"backwards"`, `"both"` or `"auto"`.';
  }
  return typeof value === "string" && isSafeCssEasing(value)
    ? undefined
    : "`easing` takes an easing name or function string.";
}

function validateTiming(
  body: Record<string, unknown>,
  source: StructSource | undefined,
  sources: WeakMap<object, StructSource>,
  report: ReportFn,
): void {
  const timing = body["timing"];
  if (!isPlainObject(timing)) {
    report(
      "`timing` must be a `{ … }` block.",
      source?.values.get("timing") ?? source?.keys.get("timing"),
    );
    delete body["timing"];
    return;
  }
  const timingSource = sources.get(timing);
  for (const [key, value] of Object.entries(timing)) {
    const error = validateTimingField(timing, key, value);
    if (!error) continue;
    const span = TIMELINE_TIMING_FIELDS.has(key)
      ? (timingSource?.values.get(key) ?? timingSource?.keys.get(key) ?? source?.keys.get("timing"))
      : (timingSource?.keys.get(key) ?? source?.keys.get("timing"));
    report(error, span);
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
  const diagnostics: InkDiagnostic[] = [];
  const source = sources.get(body);
  const builtinColors = ctx.config?.definitions?.builtins?.["color"] as BuiltinColors;
  const report: ReportFn = (message, span) => {
    const at = span ?? fallback;
    diagnostics.push({
      message,
      severity: ErrorType.Error,
      source: makeSource(at.from, at.to, ctx),
    });
  };
  const { keyframes, timing } = body;
  for (const keyframe of Array.isArray(keyframes) ? keyframes : []) {
    if (isPlainObject(keyframe)) readLibraryConstants(keyframe, sources.get(keyframe), fallback, ctx, checks);
  }
  if (isPlainObject(timing)) readLibraryConstants(timing, sources.get(timing), fallback, ctx, checks);
  for (const key of Object.keys(body)) {
    if (!TOP_LEVEL_FIELDS.has(key)) {
      report(
        `\`${key}\` is not a \`texteffect\` field. A \`texteffect\` sets \`keyframes\` and \`timing\`.`,
        source?.keys.get(key),
      );
      delete body[key];
    }
  }
  if ("keyframes" in body) {
    validateKeyframes(body, source, sources, builtinColors, report);
  }
  if ("timing" in body) {
    validateTiming(body, source, sources, report);
  }
  return diagnostics;
}
