export const REFUSED_VALUE = "Initial value must be a number, string, boolean, or reference";

export const REFUSED_LOGIC = "Property strings cannot contain any logic.";

export const withoutValueRefusals = (reported: readonly string[]): string[] =>
  reported.filter((error) => ![REFUSED_VALUE, REFUSED_LOGIC].some((refusal) => error.endsWith(` ${refusal}`)));
