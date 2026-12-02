import type { Plain, Tolerance } from "./caseFormat";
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

const sameNumber = (expected: number, actual: number, tolerance: Tolerance | undefined): boolean =>
  tolerance === "one-ulp" ? withinOneUlp(expected, actual) : Object.is(expected, actual);

const sameText = (expected: string, actual: string, tolerance: Tolerance | undefined): boolean => {
  if (expected === actual) {
    return true;
  }
  if (tolerance !== "one-ulp") {
    return false;
  }
  const expectedNumerals = expected.match(NUMERAL) ?? [];
  const actualNumerals = actual.match(NUMERAL) ?? [];
  const expectedRest = expected.split(NUMERAL);
  const actualRest = actual.split(NUMERAL);
  return (
    expectedNumerals.length === actualNumerals.length &&
    expectedRest.every((text, index) => text === actualRest[index]) &&
    expectedNumerals.every((numeral, index) =>
      withinOneUlp(Number(numeral), Number(actualNumerals[index])),
    )
  );
};

type NumberLike = number | { readonly $number: "nan" | "inf" | "-inf" | "-0" };

const isNumberLike = (plain: Plain | undefined): plain is NumberLike =>
  typeof plain === "number" || (plain !== undefined && isSpecialNumber(plain));

type PlainMap = { readonly [key: string]: Plain | undefined };

const mapOf = (plain: Plain | undefined): PlainMap | null =>
  plain !== undefined && plain !== null && typeof plain === "object" && !Array.isArray(plain)
    ? (plain as PlainMap)
    : null;

export const firstDifference = (
  expected: Plain | undefined,
  actual: Plain | undefined,
  tolerance?: Tolerance,
  field = "",
): Difference | null => {
  if (isNumberLike(expected) && isNumberLike(actual)) {
    return sameNumber(numberOf(expected), numberOf(actual), tolerance)
      ? null
      : { field, expected, actual };
  }
  if (typeof expected === "string" && typeof actual === "string") {
    return sameText(expected, actual, tolerance) ? null : { field, expected, actual };
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const length = Math.max(expected.length, actual.length);
    for (let index = 0; index < length; index += 1) {
      const difference = firstDifference(
        expected[index],
        actual[index],
        tolerance,
        `${field}[${index}]`,
      );
      if (difference) {
        return difference;
      }
    }
    return null;
  }
  const expectedMap = mapOf(expected);
  const actualMap = mapOf(actual);
  if (expectedMap && actualMap) {
    for (const key of new Set([...Object.keys(expectedMap), ...Object.keys(actualMap)])) {
      const difference = firstDifference(
        expectedMap[key],
        actualMap[key],
        tolerance,
        field === "" ? key : `${field}.${key}`,
      );
      if (difference) {
        return difference;
      }
    }
    return null;
  }
  return expected === actual ? null : { field, expected, actual };
};
