const BOX_SIZE =
  /^(?:(?:min|max)[-_]?)?(?:width|height|(?:inline|block)[-_]?size)$|^padding|^border(?!.*(?:color|radius|style|image|spacing|collapse))/i;

const TRANSITION_TIMING = /^(?:[-+]?[\d.]|ease|linear|step|cubic-bezier|calc$|var$|normal$|allow-discrete$)/i;

const ARGUMENTS = /\([^()]*\)/g;

const withoutArguments = (value: string): string => {
  const outer = value.replace(ARGUMENTS, "");
  return outer === value ? value : withoutArguments(outer);
};

export const resizesBox = (property: string): boolean => BOX_SIZE.test(property);

const transitionResizes = (part: string): boolean => {
  const property =
    part
      .trim()
      .split(/\s+/)
      .find((word) => !TRANSITION_TIMING.test(word)) ?? "all";
  return property === "all" || property === "layout" || resizesBox(property);
};

export const mayResizeBox = (key: string, value: unknown): boolean => {
  if (typeof value !== "string" || value.trim().toLowerCase() === "none") {
    return false;
  }
  if (/^transition[-_]duration$/.test(key)) {
    return /[1-9]/.test(value);
  }
  return /^transition(?:[-_]property)?$/.test(key)
    ? withoutArguments(value).split(",").some(transitionResizes)
    : /^animation(?:[-_]name)?$/.test(key);
};
