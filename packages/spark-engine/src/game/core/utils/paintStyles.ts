import { getCssPropertyNames } from "../../../../../sparkle-style-transformer/src/utils/getCssPropertyNames";
import { isInnerBlock, styleParts } from "./styleParts";

const PAINT =
  /^(?:background(?!.*(?:attachment|blend|clip|origin|position|repeat|size))|border(?!.*(?:collapse|color|image|radius|spacing|style))|outline(?:-style)?$|box-shadow$|backdrop-filter$|content$|--image$)/;

const NO_PAINT = /^(?:|0(?:px)?|none|transparent|normal)$/i;

export const paintNames = (key: string): string[] => getCssPropertyNames(key).filter((name) => PAINT.test(name));

const written = (value: unknown): unknown =>
  value !== null && typeof value === "object" && "$name" in value ? value.$name : value;

export const paintsWith = (value: unknown): boolean => value != null && !NO_PAINT.test(String(written(value)).trim());

export const paintsBox = (style: object | null | undefined): boolean =>
  Object.entries(style ?? {}).some(([key, value]) =>
    isInnerBlock(value) ? paintsBox(value) : paintsWith(value) && paintNames(key).length > 0,
  );

export const stylesPaint = (
  styles: Record<string, unknown> | undefined,
  names: readonly string[],
  around: readonly string[],
): boolean =>
  styles !== undefined &&
  [...new Set([...names, ...around])]
    .flatMap((name) => styleParts(styles, name))
    .some(({ targets, block }) => targets.some((words) => words.every((word) => names.includes(word))) && paintsBox(block));
