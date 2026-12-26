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

export const timesTransition = (key: string): boolean => /^transition[-_]duration$/.test(key);

const NAMES_PROPERTIES = /^transition(?:[-_]property)?$/;

export const namesTransition = (style: object): boolean => Object.keys(style).some((key) => NAMES_PROPERTIES.test(key));

export const mayResizeBox = (key: string, value: unknown, named = false): boolean => {
  if (typeof value !== "string" || value.trim().toLowerCase() === "none") {
    return false;
  }
  if (timesTransition(key)) {
    return !named && /[1-9]/.test(value);
  }
  return NAMES_PROPERTIES.test(key)
    ? withoutArguments(value).split(",").some(transitionResizes)
    : /^animation(?:[-_]name)?$/.test(key);
};
