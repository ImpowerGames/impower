import { styleParts } from "./styleParts";

const PAINT =
  /^(?:background(?!.*(?:attachment|blend|clip|origin|position|repeat|size))|border(?!.*(?:radius|spacing|collapse))|outline(?!.*offset)|box[-_]?shadow$|backdrop[-_]?filter$|content$|image$)/i;

const NO_PAINT = /^(?:|0(?:px)?|none|transparent|normal)$/i;

export const paintsWith = (key: string, value: unknown): boolean => paintsBox({ [key]: value });

export const paintsBox = (style: unknown): boolean =>
  style !== null &&
  typeof style === "object" &&
  Object.entries(style).some(([key, value]) =>
    value !== null && typeof value === "object" ? paintsBox(value) || PAINT.test(key) : value != null && PAINT.test(key) && !NO_PAINT.test(String(value).trim()),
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
