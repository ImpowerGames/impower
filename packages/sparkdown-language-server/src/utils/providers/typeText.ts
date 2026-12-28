export const ERROR_TYPE = "*error-type*";

const CHECKED = /^@checked /;

export const readableType = (type: string, truncated: boolean): string =>
  `${type.replace(CHECKED, "").replaceAll(ERROR_TYPE, "any")}${truncated ? "…" : ""}`;
