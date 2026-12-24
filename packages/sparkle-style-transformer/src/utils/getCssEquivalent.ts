import {
  CSS_ALIASES,
  SPARKLE_TO_CSS_NAME_MAP,
} from "../constants/CSS_ALIASES.js";
import { CSS_UTILITIES } from "../constants/CSS_UTILITIES.js";
import { STYLE_ALIASES } from "../constants/STYLE_ALIASES.js";
import { STYLE_TRANSFORMERS } from "../constants/STYLE_TRANSFORMERS.js";
import type {
  StyleTransformer,
  ThemeVariables,
} from "../types/themeVariables.js";
import {
  escapeCssNames,
  parseComponentValues,
  splitAt,
  TokenType,
} from "./cssSyntax.js";
import { getCssPropertyName } from "./getCssPropertyName.js";
import { getCssWideKeyword } from "./getCssWideKeyword.js";
import { resolveCustomPropertyNames } from "./resolveCustomPropertyNames.js";

const LENGTH_PROPERTY_SUFFIX = /-(width|height|top|bottom|left|right)$/;

const keep = (v: string) => v;

const hasValueSlot = (
  cssUtility: Record<string, Record<string, string>>,
): boolean => Object.values(cssUtility[""] ?? {}).some((v) => v === "");

const isNumber = (value: unknown): boolean => !Number.isNaN(Number(value));

const getCssValueText = (value: unknown): string => {
  if (value == null) {
    return "";
  }
  if (Array.isArray(value)) {
    return value.join(" ");
  }
  if (typeof value === "object") {
    return "";
  }
  return String(value);
};

const getUnrecognizedCssValue = (name: string, value: unknown): string => {
  if (name === "animation-name") {
    return splitAt(parseComponentValues(getCssValueText(value)), TokenType.Comma)
      .map((part) => part.map(String).join(""))
      .map((names, _, list) =>
        escapeCssNames(list.length > 1 ? names.trim() : names),
      )
      .join(", ");
  }
  if (LENGTH_PROPERTY_SUFFIX.test(name)) {
    if (Array.isArray(value)) {
      return value.map((x) => (isNumber(x) ? `${x}px` : x)).join(" ");
    }
    if (
      typeof value === "number" ||
      (typeof value === "string" && value && isNumber(value))
    ) {
      return `${value}px`;
    }
  }
  return getCssValueText(value);
};

const SPARKLE_ALIASES: Readonly<Record<string, string>> = {
  ...STYLE_ALIASES,
  ...CSS_ALIASES,
};

const SPARKLE_NAME_MEMO_LIMIT = 4096;
const sparkleNames = new Map<string, string>();

export const getSparklePropertyName = (key: string): string => {
  const known = sparkleNames.get(key);
  if (known !== undefined) {
    return known;
  }
  const name = getCssPropertyName(key);
  const resolved = Object.hasOwn(SPARKLE_ALIASES, name)
    ? SPARKLE_ALIASES[name]!
    : name;
  if (sparkleNames.size >= SPARKLE_NAME_MEMO_LIMIT) {
    sparkleNames.clear();
  }
  sparkleNames.set(key, resolved);
  return resolved;
};

const resolveAuthoredValue = (value: unknown): unknown => {
  if (typeof value === "string") {
    return resolveCustomPropertyNames(value);
  }
  if (Array.isArray(value)) {
    return value.map(resolveAuthoredValue);
  }
  return value;
};

export const getCssEquivalent = (
  key: string,
  authoredValue: unknown,
  theme: ThemeVariables,
  includeUnrecognized = true,
): [cssPropName: string, cssPropValue: string][] => {
  const styleTransformers: Record<string, StyleTransformer> =
    STYLE_TRANSFORMERS;

  const cssUtilities: Record<
    string,
    Record<string, Record<string, string>>
  > = CSS_UTILITIES;

  const entries: [string, string][] = [];

  const value = resolveAuthoredValue(authoredValue);
  const sparklePropName = getSparklePropertyName(key);
  const cssUtility = cssUtilities[sparklePropName];
  const text = getCssValueText(value);
  const resolve = styleTransformers[sparklePropName] ?? keep;
  const keyword = getCssWideKeyword(text);
  const keywordTarget: string | undefined = (
    SPARKLE_TO_CSS_NAME_MAP as Record<string, string>
  )[sparklePropName];
  if (cssUtility && keyword && keywordTarget && !hasValueSlot(cssUtility)) {
    entries.push([keywordTarget, keyword]);
  } else if (cssUtility) {
    const defaultSelector = cssUtility[""];
    if (defaultSelector) {
      for (let [k, v] of Object.entries(defaultSelector)) {
        if (v === "") {
          v = resolve(text, theme);
        }
        if (v) {
          entries.push([k, v]);
        }
      }
    }
    const valueSelector = cssUtility[text];
    if (valueSelector && valueSelector !== defaultSelector) {
      for (let [k, v] of Object.entries(valueSelector)) {
        if (v === "") {
          v = resolve(text, theme);
        }
        if (v) {
          entries.push([k, v]);
        }
      }
    }
  } else if (includeUnrecognized) {
    const name = getCssPropertyName(key);
    entries.push([name, getUnrecognizedCssValue(name, value)]);
  }

  return entries;
};
