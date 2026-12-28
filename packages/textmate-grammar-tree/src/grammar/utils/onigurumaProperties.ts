import {
  classBody,
  type CodeRange,
  ONIGURUMA_LETTER_RANGES,
  ONIGURUMA_NONSPACING_MARK_RANGES,
  ONIGURUMA_NUMBER_RANGES,
  parseRanges,
} from "./onigurumaRanges";

export const PROPERTY_RANGES: ReadonlyMap<string, CodeRange[]> = new Map([
  ["L", parseRanges(ONIGURUMA_LETTER_RANGES)],
  ["N", parseRanges(ONIGURUMA_NUMBER_RANGES)],
  ["Mn", parseRanges(ONIGURUMA_NONSPACING_MARK_RANGES)],
]);

const PROPERTY_IN_CLASS = /\\p\{(\w+)\}/g;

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
          pattern.source.replace(PROPERTY_IN_CLASS, (escape, name) => {
            const ranges = PROPERTY_RANGES.get(name);
            return ranges ? classBody(ranges) : escape;
          }),
          pattern.flags,
        ))
      : pattern;
};
