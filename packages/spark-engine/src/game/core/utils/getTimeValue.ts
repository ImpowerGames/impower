import { timeValue } from "@impower/sparkdown/src/display/displayRuns";

export const getSeconds = (value: string): number | undefined => timeValue(value);

export const getTimeValue = (
  value: string | number | undefined,
  defaultValue = undefined,
): number | undefined => {
  if (typeof value === "number") {
    return value;
  }
  const num = Number(value);
  if (!Number.isNaN(num)) {
    return num;
  }
  if (typeof value === "string") {
    return getSeconds(value);
  }
  return defaultValue;
};
