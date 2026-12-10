import type { Literal, LiteralEntry, Scalar, Value } from "../../src/vm";
import type { Plain, PlainLiteral, PlainLiteralEntry, SpecialNumber } from "./caseFormat";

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
  if (Object.keys(plain).length !== 1 || !Object.hasOwn(plain, SPECIAL_KEY)) {
    return false;
  }
  const name = (plain as { [key: string]: Plain })[SPECIAL_KEY];
  return typeof name === "string" && Object.hasOwn(SPECIAL_NUMBERS, name);
};

export const numberOf = (plain: number | SpecialNumber): number =>
  typeof plain === "number" ? plain : SPECIAL_NUMBERS[plain.$number];

const plainNumber = (value: number): number | SpecialNumber => {
  const special = specialNameOf(value);
  return special === null ? value : { [SPECIAL_KEY]: special };
};

export const toPlain = (value: Value): Plain => {
  if (typeof value === "number") {
    return plainNumber(value);
  }
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(toPlain);
  }
  if (typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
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
    Object.entries(plain as { [key: string]: Plain }).map(([key, entry]) => {
      if (key.startsWith("$") && !key.startsWith("$$")) {
        throw new Error(`The map key ${key} begins with one dollar sign, and a case writes such a key with two.`);
      }
      return [key.startsWith("$") ? key.slice(1) : key, fromPlain(entry)];
    }),
  );
};

export const toPlainLiteral = (literal: Literal): PlainLiteral => {
  if (typeof literal === "number") {
    return plainNumber(literal);
  }
  if (literal === null || typeof literal !== "object") {
    return literal;
  }
  return {
    entries: literal.entries.map(
      (entry): PlainLiteralEntry =>
        "key" in entry
          ? { key: toPlainLiteral(entry.key) as Exclude<PlainLiteral, null>, value: toPlainLiteral(entry.value) }
          : { value: toPlainLiteral(entry.value) },
    ),
    ...(literal.partial ? { partial: true as const } : {}),
  };
};

export const fromPlainLiteral = (plain: PlainLiteral): Literal => {
  if (plain === null || typeof plain !== "object") {
    return plain;
  }
  if ("$number" in plain) {
    return numberOf(plain);
  }
  return {
    entries: plain.entries.map(
      (entry): LiteralEntry =>
        "key" in entry
          ? { key: fromPlainLiteral(entry.key) as Exclude<Literal, null>, value: fromPlainLiteral(entry.value) }
          : { value: fromPlainLiteral(entry.value) },
    ),
    ...(plain.partial ? { partial: true } : {}),
  };
};
