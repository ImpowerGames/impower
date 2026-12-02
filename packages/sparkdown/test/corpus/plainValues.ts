import type { Scalar, Value } from "../../src/vm";
import type { Plain, SpecialNumber } from "./caseFormat";

export const isScalar = (value: unknown): value is Scalar =>
  value === null || ["boolean", "number", "string"].includes(typeof value);

const SPECIAL_KEY = "$number";

const SPECIAL_NUMBERS: Readonly<Record<SpecialNumber["$number"], number>> = {
  nan: Number.NaN,
  inf: Number.POSITIVE_INFINITY,
  "-inf": Number.NEGATIVE_INFINITY,
  "-0": -0,
};

const specialNameOf = (value: number): SpecialNumber["$number"] | null => {
  if (Number.isNaN(value)) {
    return "nan";
  }
  if (value === Number.POSITIVE_INFINITY) {
    return "inf";
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return "-inf";
  }
  return Object.is(value, -0) ? "-0" : null;
};

export const isSpecialNumber = (plain: Plain): plain is SpecialNumber => {
  if (plain === null || typeof plain !== "object" || Array.isArray(plain)) {
    return false;
  }
  const keys = Object.keys(plain);
  const name = (plain as { [key: string]: Plain })[SPECIAL_KEY];
  return keys.length === 1 && typeof name === "string" && name in SPECIAL_NUMBERS;
};

export const numberOf = (plain: number | SpecialNumber): number =>
  typeof plain === "number" ? plain : SPECIAL_NUMBERS[plain.$number];

export const toPlain = (value: Value): Plain => {
  if (typeof value === "number") {
    const special = specialNameOf(value);
    return special === null ? value : { [SPECIAL_KEY]: special };
  }
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(toPlain);
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key.startsWith("$") ? `$${key}` : key, toPlain(entry)]),
    );
  }
  throw new Error(`A ${typeof value} has no plain form, so a corpus case cannot hold it.`);
};

export const fromPlain = (plain: Plain): Value => {
  if (plain === null || typeof plain !== "object") {
    return plain;
  }
  if (Array.isArray(plain)) {
    return plain.map(fromPlain);
  }
  if (isSpecialNumber(plain)) {
    return numberOf(plain);
  }
  return Object.fromEntries(
    Object.entries(plain as { [key: string]: Plain }).map(([key, entry]) => [
      key.startsWith("$") ? key.slice(1) : key,
      fromPlain(entry),
    ]),
  );
};
