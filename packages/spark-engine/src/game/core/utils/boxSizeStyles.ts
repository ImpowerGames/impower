const BOX_SIZE =
  /^(?:(?:min|max)[-_]?)?(?:width|height|(?:inline|block)[-_]?size)$|^padding|^border(?!.*(?:color|radius|style|image|spacing|collapse))/i;

const TRANSITION_TIMING = /^(?:[\d.]|ease|linear|step|cubic-bezier|normal$|allow-discrete$)/i;

const TOP_LEVEL_COMMA = /,(?![^()]*\))/;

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
  return /^transition(?:[-_]property)?$/.test(key)
    ? value.split(TOP_LEVEL_COMMA).some(transitionResizes)
    : /^animation(?:[-_]name)?$/.test(key);
};
