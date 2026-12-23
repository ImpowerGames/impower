import {
  METHOD_PREFIX,
  STDLIB_METHOD_NAMES,
  STDLIB_SIGNATURES,
  VARIADIC_ARITY,
  pureStdLibTypes,
} from "./StdLibSignatures";

export const NativeOperator = {
  Add: "+",
  Subtract: "-",
  Divide: "/",
  FloorDivide: "//",
  Multiply: "*",
  Mod: "%",
  Negate: "_",
  Equal: "==",
  Greater: ">",
  Less: "<",
  GreaterThanOrEquals: ">=",
  LessThanOrEquals: "<=",
  NotEquals: "!=",
  Not: "not",
  And: "and",
  Or: "or",
  LuauTruthy: "TRUTHY",
  Concat: "..",
  Min: "MIN",
  Max: "MAX",
  Pow: "POW",
  Floor: "FLOOR",
  Ceiling: "CEILING",
  Int: "INT",
  Float: "FLOAT",
  Length: "LEN",
} as const;

const UNARY_OPERATORS: ReadonlySet<string> = new Set([
  NativeOperator.Negate,
  NativeOperator.Not,
  NativeOperator.LuauTruthy,
  NativeOperator.Floor,
  NativeOperator.Ceiling,
  NativeOperator.Int,
  NativeOperator.Float,
  NativeOperator.Length,
]);

export const NATIVE_FUNCTION_ARITIES: ReadonlyMap<string, number> = new Map([
  ...Object.values(NativeOperator).map(
    (name): [string, number] => [name, UNARY_OPERATORS.has(name) ? 1 : 2],
  ),
  ...[...STDLIB_SIGNATURES]
    .filter(([, signature]) => signature.arity !== 0 && pureStdLibTypes(signature))
    .map(([name, { arity }]): [string, number] => [name, arity]),
  ...[...STDLIB_METHOD_NAMES].map(
    (name): [string, number] => [`${METHOD_PREFIX}${name}`, VARIADIC_ARITY],
  ),
]);

export function isNativeFunction(name: string): boolean {
  return NATIVE_FUNCTION_ARITIES.has(name);
}
