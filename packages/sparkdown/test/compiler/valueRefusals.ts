import { coded } from "../reportText";
export const REFUSED_VALUE = coded("unreadable-property-value");

export const REFUSED_LOGIC = "Property strings cannot contain any logic.";

export const withoutValueRefusals = (reported: readonly string[]): string[] =>
  reported.filter((error) => ![REFUSED_VALUE, REFUSED_LOGIC].some((refusal) => error.endsWith(` ${refusal}`)));
