import { getCssPropertyNames } from "../../../../../sparkle-style-transformer/src/utils/getCssPropertyNames";
import { styleParts } from "./styleParts";

const PAINT =
  /^(?:background(?!.*(?:attachment|blend|clip|origin|position|repeat|size))|border(?!.*(?:radius|spacing|collapse))|outline(?!.*offset)|box-shadow$|backdrop-filter$|content$|--image$)/;

const NO_PAINT = /^(?:|0(?:px)?|none|transparent|normal)$/i;

export const paintNames = (key: string): string[] => getCssPropertyNames(key).filter((name) => PAINT.test(name));

export const paintsWith = (value: unknown): boolean =>
  value != null && (typeof value === "object" || !NO_PAINT.test(String(value).trim()));

export const paintsBox = (style: unknown): boolean =>
  style !== null &&
  typeof style === "object" &&
  Object.entries(style).some(([key, value]) => paintsBox(value) || (paintsWith(value) && paintNames(key).length > 0));

export const stylesPaint = (
  styles: Record<string, unknown> | undefined,
  names: readonly string[],
  around: readonly string[],
): boolean =>
  styles !== undefined &&
  [...new Set([...names, ...around])]
    .flatMap((name) => styleParts(styles, name))
    .some(({ targets, block }) => targets.some((words) => words.every((word) => names.includes(word))) && paintsBox(block));
