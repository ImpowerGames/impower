import {
  classBody,
  type CodeRange,
  complement,
  ONIGURUMA_LETTER_RANGES,
  ONIGURUMA_NONSPACING_MARK_RANGES,
  ONIGURUMA_NUMBER_RANGES,
  parseRanges,
} from "./onigurumaRanges";

const PROPERTY_RANGES: ReadonlyMap<string, CodeRange[]> = new Map([
  ["L", parseRanges(ONIGURUMA_LETTER_RANGES)],
  ["N", parseRanges(ONIGURUMA_NUMBER_RANGES)],
  ["Mn", parseRanges(ONIGURUMA_NONSPACING_MARK_RANGES)],
]);

const propertyEscapes = (
  has: (ranges: CodeRange[]) => string,
  lacks: (ranges: CodeRange[]) => string,
): Record<string, string> =>
  Object.fromEntries(
    Array.from(PROPERTY_RANGES, ([name, ranges]) => [
      [`p{${name}}`, has(ranges)],
      [`P{${name}}`, lacks(ranges)],
    ]).flat(),
  );

export const PROPERTY_MARKERS = propertyEscapes(() => "", () => "");

export const propertiesOutsideClass = () =>
  propertyEscapes(
    (ranges) => `[${classBody(ranges)}]`,
    (ranges) => `[^${classBody(ranges)}]`,
  );

export const propertiesInClass = () =>
  propertyEscapes(classBody, (ranges) => classBody(complement(ranges)));

const CLASS_PARTS = /\\([pP]\{\w+\})|\\[^]|[[\]]/g;

const resolveProperties = (source: string) => {
  const outside = propertiesOutsideClass();
  const inside = propertiesInClass();
  let inClass = false;
  return source.replace(CLASS_PARTS, (part, property) => {
    if (part === "[" || part === "]") {
      inClass = part === "[";
    }
    return (inClass ? inside : outside)[property] ?? part;
  });
};

const readDifferently = Array.from(PROPERTY_RANGES, ([name, ranges]) => {
  const native = `\\p{${name}}`;
  const known = `[${classBody(ranges)}]`;
  return `(?!${known})${native}|(?!${native})${known}`;
}).join("|");

let unshared: RegExp | undefined;

export const hasUnsharedCharacter = (text: string): boolean =>
  /[^\x00-\x7f]/.test(text) &&
  (unshared ??= new RegExp(
    `(?=[^\\x00-\\x7f])(?:${readDifferently})`,
    "u",
  )).test(text);

export const classesReadAsOniguruma = (
  pattern: RegExp,
): ((text: string) => RegExp) => {
  let resolved: RegExp | undefined;
  return (text) =>
    hasUnsharedCharacter(text)
      ? (resolved ??= new RegExp(
          resolveProperties(pattern.source),
          pattern.flags,
        ))
      : pattern;
};
