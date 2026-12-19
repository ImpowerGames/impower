import { readAlpha, readColor } from "../../../morph/color";
import { ErrorType } from "../../../runtime/Error";
import type { InkDiagnostic } from "../../types/diagnosticTypes";
import type {
  TextEffectColor,
  TextEffectLength,
  TextEffectLengthUnit,
  TextEffectTranslate,
} from "../../types/textEffectTypes";
import type { LowerContext } from "../context";
import { ConfigVariable } from "../define/defineScalars";
import type { SourceSpan, StructSource } from "../define/structSource";
import { makeSource } from "../weave/debugMetadata";

const TOP_LEVEL_FIELDS: ReadonlySet<string> = new Set(["keyframes", "timing"]);

const KEYFRAME_FIELDS: ReadonlySet<string> = new Set([
  "translate",
  "rotate",
  "scale",
  "opacity",
  "color",
  "offset",
  "easing",
]);

const TIMING_FIELDS: ReadonlySet<string> = new Set([
  "duration",
  "delay",
  "easing",
  "iterations",
  "direction",
  "fill",
  "stagger_delay",
]);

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

// value-level: an already-read string value, holding a plain finite number
const PLAIN_NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

// value-level: an already-read string value, holding zero without a unit
const ZERO_NUMBER = /^[-+]?(?:0+(?:\.0*)?|\.0+)(?:e[-+]?\d+)?$/i;

// value-level: an already-read length token with its unit
const LENGTH_TOKEN = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(em|%|px)$/i;

// value-level: an already-read angle token with its unit
const ANGLE_TOKEN = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(deg|turn)$/i;

// value-level: an already-read time token with its unit
const TIME_TOKEN = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(ms|s)$/i;

// value-level: an already-read color token with an optional alpha suffix
const COLOR_WITH_ALPHA = /^([_\p{L}][_\p{L}0-9-]*)\/(\S+)$/u;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ZERO_LENGTH: TextEffectLength = { value: 0, unit: "px" };

function parseLengthToken(token: string): TextEffectLength | undefined {
  // value-level: an already-read length token
  if (ZERO_NUMBER.test(token)) {
    return { value: 0, unit: "px" };
  }
  // value-level: an already-read length token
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
    return value === 0 ? { x: { ...ZERO_LENGTH }, y: { ...ZERO_LENGTH } } : undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: already-read translate lengths separated by whitespace
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 1 && parts.length !== 2) return undefined;
  const x = parseLengthToken(parts[0]!);
  if (!x) return undefined;
  if (parts.length === 1) {
    return { x, y: { ...ZERO_LENGTH } };
  }
  const y = parseLengthToken(parts[1]!);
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
  // value-level: an already-read angle token
  if (ZERO_NUMBER.test(trimmed)) return 0;
  // value-level: an already-read angle token
  const match = ANGLE_TOKEN.exec(trimmed);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const unit = match[2]!.toLowerCase();
  const degrees = unit === "turn" ? amount * 360 : amount;
  return degrees === 0 ? 0 : degrees;
}

function parseScale(value: unknown): [number, number] | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? [value, value] : undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // value-level: already-read scale factors separated by whitespace
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 1 && parts.length !== 2) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    // value-level: an already-read scale factor
    if (!PLAIN_NUMBER.test(part)) return undefined;
    const n = Number(part);
    if (!Number.isFinite(n)) return undefined;
    numbers.push(n);
  }
  return numbers.length === 1 ? [numbers[0]!, numbers[0]!] : [numbers[0]!, numbers[1]!];
}

function parseOpacity(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value >= 0 && value <= 1 ? value : undefined;
}

function parseColor(
  value: unknown,
  builtinColors: Record<string, { value?: unknown }> | undefined,
): TextEffectColor | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const lookup = (name: string): TextEffectColor | undefined => {
    if (builtinColors && Object.hasOwn(builtinColors, name)) {
      const builtinValue = builtinColors[name]?.value;
      if (typeof builtinValue === "string") {
        const parsed = readColor(builtinValue);
        if (parsed?.kind === "color") return parsed.color;
      }
    }
    const parsed = readColor(name);
    return parsed?.kind === "color" ? parsed.color : undefined;
  };
  // value-level: an already-read color token with an optional alpha suffix
  const slash = COLOR_WITH_ALPHA.exec(trimmed);
  if (slash) {
    const base = lookup(slash[1]!);
    const alpha = readAlpha(slash[2]!);
    if (base && alpha !== undefined) {
      return [base[0], base[1], base[2], alpha];
    }
    return undefined;
  }
  return lookup(trimmed);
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

export function validateAndLowerTextEffectBody(
  body: Record<string, unknown>,
  sources: WeakMap<object, StructSource>,
  fallback: SourceSpan,
  ctx: LowerContext,
): InkDiagnostic[] {
  const diagnostics: InkDiagnostic[] = [];
  const source = sources.get(body);
  const builtinColors = ctx.config?.definitions?.builtins?.["color"] as
    | Record<string, { value?: unknown }>
    | undefined;

  const report = (message: string, span: SourceSpan | undefined) => {
    const at = span ?? fallback;
    diagnostics.push({
      message,
      severity: ErrorType.Error,
      source: makeSource(at.from, at.to, ctx),
    });
  };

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
    const rawKeyframes = body["keyframes"];
    if (!Array.isArray(rawKeyframes)) {
      report(
        "`keyframes` must be a block of keyframe entries.",
        source?.values.get("keyframes") ?? source?.keys.get("keyframes"),
      );
      delete body["keyframes"];
    } else {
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
        const entrySource = sources.get(entry);
        const valueSpan = (key: string) =>
          entrySource?.values.get(key) ?? entrySource?.keys.get(key) ?? listSource?.items[i];
        for (const [key, value] of Object.entries(entry)) {
          if (!KEYFRAME_FIELDS.has(key)) {
            report(
              `\`${key}\` is not a \`texteffect\` keyframe property. A keyframe sets \`translate\`, \`rotate\`, \`scale\`, \`opacity\`, \`color\`, \`offset\` and \`easing\`.`,
              entrySource?.keys.get(key) ?? listSource?.items[i],
            );
            delete entry[key];
            continue;
          }
          if (value instanceof ConfigVariable) continue;
          if (key === "translate") {
            const parsed = parseTranslate(value);
            if (!parsed) {
              report(
                "`translate` takes one or two lengths in `em`, `%` or `px` (e.g. `translate = \"0 -15%\"`).",
                valueSpan(key),
              );
              delete entry[key];
            } else {
              entry[key] = parsed;
            }
          } else if (key === "rotate") {
            const parsed = parseRotate(value);
            if (parsed === undefined) {
              report(
                "`rotate` takes an angle in `deg` or `turn` (e.g. `rotate = \"-6deg\"`).",
                valueSpan(key),
              );
              delete entry[key];
            } else {
              entry[key] = parsed;
            }
          } else if (key === "scale") {
            const parsed = parseScale(value);
            if (!parsed) {
              report(
                "`scale` takes one or two plain numbers (e.g. `scale = 1.2` or `scale = \"1.2 0.8\"`).",
                valueSpan(key),
              );
              delete entry[key];
            } else {
              entry[key] = parsed;
            }
          } else if (key === "opacity") {
            const parsed = parseOpacity(value);
            if (parsed === undefined) {
              report(
                "`opacity` takes a number from 0 to 1 (e.g. `opacity = 0.5`).",
                valueSpan(key),
              );
              delete entry[key];
            } else {
              entry[key] = parsed;
            }
          } else if (key === "color") {
            const parsed = parseColor(value, builtinColors);
            if (!parsed) {
              report(
                "`color` takes a colour as `text-color` does (e.g. `color = \"#ff8000\"` or `color = \"red\"`).",
                valueSpan(key),
              );
              delete entry[key];
            } else {
              entry[key] = parsed;
            }
          } else if (key === "offset") {
            if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
              report("`offset` takes a number from 0 to 1.", valueSpan(key));
              delete entry[key];
            }
          } else if (key === "easing") {
            if (typeof value !== "string" || !value.trim()) {
              report("`easing` takes an easing name or function string.", valueSpan(key));
              delete entry[key];
            }
          }
        }
        lowered.push(entry);
      }
      body["keyframes"] = lowered;
    }
  }

  if ("timing" in body) {
    const timing = body["timing"];
    if (!isPlainObject(timing)) {
      report(
        "`timing` must be a `{ … }` block.",
        source?.values.get("timing") ?? source?.keys.get("timing"),
      );
      delete body["timing"];
    } else {
      const timingSource = sources.get(timing);
      const valueSpan = (key: string) =>
        timingSource?.values.get(key) ?? timingSource?.keys.get(key) ?? source?.keys.get("timing");
      for (const [key, value] of Object.entries(timing)) {
        if (!TIMING_FIELDS.has(key)) {
          report(
            `\`${key}\` is not a \`texteffect\` timing field. \`timing\` takes \`duration\`, \`delay\`, \`easing\`, \`iterations\`, \`direction\`, \`fill\` and \`stagger_delay\`.`,
            timingSource?.keys.get(key) ?? source?.keys.get("timing"),
          );
          delete timing[key];
          continue;
        }
        if (value instanceof ConfigVariable) continue;
        if (key === "duration" || key === "stagger_delay") {
          const parsed = parseTimeSeconds(value, false);
          if (parsed === undefined) {
            report(
              `\`${key}\` takes a non-negative time in seconds or \`ms\`/\`s\` (e.g. \`${key} = 0.06\`).`,
              valueSpan(key),
            );
            delete timing[key];
          } else {
            timing[key] = parsed;
          }
        } else if (key === "delay") {
          const parsed = parseTimeSeconds(value, true);
          if (parsed === undefined) {
            report(
              "`delay` takes a time in seconds or `ms`/`s` (e.g. `delay = 0`).",
              valueSpan(key),
            );
            delete timing[key];
          } else {
            timing[key] = parsed;
          }
        } else if (key === "iterations") {
          if (
            value !== "infinite" &&
            (typeof value !== "number" || !Number.isFinite(value) || value < 0)
          ) {
            report(
              "`iterations` takes a non-negative number or `\"infinite\"`.",
              valueSpan(key),
            );
            delete timing[key];
          }
        } else if (key === "direction") {
          if (typeof value !== "string" || !DIRECTIONS.has(value)) {
            report(
              "`direction` takes `\"normal\"`, `\"reverse\"`, `\"alternate\"` or `\"alternate-reverse\"`.",
              valueSpan(key),
            );
            delete timing[key];
          }
        } else if (key === "fill") {
          if (typeof value !== "string" || !FILLS.has(value)) {
            report(
              "`fill` takes `\"none\"`, `\"forwards\"`, `\"backwards\"`, `\"both\"` or `\"auto\"`.",
              valueSpan(key),
            );
            delete timing[key];
          }
        } else if (key === "easing") {
          if (typeof value !== "string" || !value.trim()) {
            report("`easing` takes an easing name or function string.", valueSpan(key));
            delete timing[key];
          }
        }
      }
    }
  }

  return diagnostics;
}
