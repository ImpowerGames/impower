import type { OwnValues } from "../types/definitionTypes";

export const isEmptied = (values: OwnValues): boolean => {
  if (typeof values === "boolean") return !values;
  const inner = Object.values(values);
  return inner.length > 0 && inner.every(isEmptied);
};
