export const STDLIB_CONSTANTS: Record<string, number | string | boolean> = {
  "math.pi": Math.PI,
  "math.huge": Infinity,
  "math.tau": Math.PI * 2,
  "math.sqrt2": Math.SQRT2,
  "math.e": Math.E,
  "math.phi": (1 + Math.sqrt(5)) / 2,
  "math.nan": NaN,

  "utf8.charpattern": "[\0-\x7F\xC2-\xF4][\x80-\xBF]*",

  _VERSION: "Luau",
};

export function lookupStdLibConstant(
  name: string,
): number | string | boolean | undefined {
  return Object.hasOwn(STDLIB_CONSTANTS, name) ? STDLIB_CONSTANTS[name] : undefined;
}
