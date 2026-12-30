import { STORY_FIELDS, type Plain, type Tolerance } from "./caseFormat";
import { isSpecialNumber, numberOf } from "./plainValues";

export interface Difference {
  readonly field: string;
  readonly expected: Plain | undefined;
  readonly actual: Plain | undefined;
}

const NUMERAL = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

const SIGN_BIT = 1n << 63n;

const ordinalOf = (value: number): bigint => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  return bits & SIGN_BIT ? -(bits ^ SIGN_BIT) : bits;
};

const withinOneUlp = (expected: number, actual: number): boolean => {
  if (Object.is(expected, actual) || expected === actual) {
    return true;
  }
  if (!Number.isFinite(expected) || !Number.isFinite(actual)) {
    return false;
  }
  const distance = ordinalOf(expected) - ordinalOf(actual);
  return distance >= -1n && distance <= 1n;
};

const sameNumeral = (expected: string, actual: string): boolean => {
  if (expected === actual) {
    return true;
  }
  const expectedNumber = Number(expected);
  const actualNumber = Number(actual);
  if (!Number.isFinite(expectedNumber) || !Number.isFinite(actualNumber)) {
    return false;
  }
  const distance = ordinalOf(expectedNumber) - ordinalOf(actualNumber);
  return distance === 1n || distance === -1n;
};

const sameText = (expected: string, actual: string, tolerant: boolean): boolean => {
  if (expected === actual) {
    return true;
  }
  if (!tolerant) {
    return false;
  }
  const expectedNumerals = expected.match(NUMERAL) ?? [];
  const actualNumerals = actual.match(NUMERAL) ?? [];
  const expectedRest = expected.split(NUMERAL);
  const actualRest = actual.split(NUMERAL);
  return (
    expectedNumerals.length === actualNumerals.length &&
    expectedRest.every((text, index) => text === actualRest[index]) &&
    expectedNumerals.every((numeral, index) => sameNumeral(numeral, actualNumerals[index]!))
  );
};

type NumberLike = number | { readonly $number: "nan" | "inf" | "-inf" | "-0" };

const isNumberLike = (plain: Plain | undefined): plain is NumberLike =>
  typeof plain === "number" || (plain !== undefined && isSpecialNumber(plain));

type PlainMap = { readonly [key: string]: Plain };

const mapOf = (plain: Plain | undefined): PlainMap | null =>
  plain !== undefined && plain !== null && typeof plain === "object" && !Array.isArray(plain)
    ? (plain as PlainMap)
    : null;

const entryOf = (map: PlainMap, key: string): Plain | undefined =>
  Object.hasOwn(map, key) ? map[key] : undefined;

const LOGGED_LINE = /(?:^|\.)logged\[\d+\]$/;

const isStoryField = (field: string, key: string): boolean =>
  STORY_FIELDS.has(key) || (key === "text" && LOGGED_LINE.test(field));

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const fieldOf = (field: string, key: string): string =>
  IDENTIFIER.test(key) ? (field === "" ? key : `${field}.${key}`) : `${field}[${JSON.stringify(key)}]`;

const differenceIn = (
  expected: Plain | undefined,
  actual: Plain | undefined,
  tolerant: boolean,
  tolerance: Tolerance | undefined,
  field: string,
): Difference | null => {
  if (isNumberLike(expected) || isNumberLike(actual)) {
    if (!isNumberLike(expected) || !isNumberLike(actual)) {
      return { field, expected, actual };
    }
    const expectedNumber = numberOf(expected);
    const actualNumber = numberOf(actual);
    const same = tolerant ? withinOneUlp(expectedNumber, actualNumber) : Object.is(expectedNumber, actualNumber);
    return same ? null : { field, expected, actual };
  }
  if (typeof expected === "string" && typeof actual === "string") {
    return sameText(expected, actual, tolerant) ? null : { field, expected, actual };
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const length = Math.max(expected.length, actual.length);
    for (let index = 0; index < length; index += 1) {
      const difference = differenceIn(expected[index], actual[index], tolerant, tolerance, `${field}[${index}]`);
      if (difference) {
        return difference;
      }
    }
    return null;
  }
  const expectedMap = mapOf(expected);
  const actualMap = mapOf(actual);
  if (expectedMap && actualMap) {
    const keys = [...new Set([...Object.keys(expectedMap), ...Object.keys(actualMap)])].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    for (const key of keys) {
      const difference = differenceIn(
        entryOf(expectedMap, key),
        entryOf(actualMap, key),
        tolerant || (tolerance === "one-ulp" && isStoryField(field, key)),
        tolerance,
        fieldOf(field, key),
      );
      if (difference) {
        return difference;
      }
    }
    return null;
  }
  return expected === actual ? null : { field, expected, actual };
};

export const firstDifference = (
  expected: Plain | undefined,
  actual: Plain | undefined,
  tolerance?: Tolerance,
): Difference | null => differenceIn(expected, actual, false, tolerance, "");
