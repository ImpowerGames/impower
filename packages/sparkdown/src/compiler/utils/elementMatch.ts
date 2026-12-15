import type { SparkProgram } from "../types/SparkProgram";

export const PICTURE_ELEMENT_NAME = "instance";

export const matchesSelector = (elementName: string, selector: string): boolean => {
  if (elementName === selector) {
    return true;
  }
  const classes = elementName.split(" ");
  return selector.split(" ").every((c) => classes.includes(c));
};

export const targetsElement = (elementName: string, target: string | undefined): boolean => {
  const selector = target ?? "self";
  return selector === "self" || matchesSelector(elementName, selector);
};

export const sameTargetElement = (elementName: string, a: string | undefined, b: string | undefined): boolean =>
  targetsElement(elementName, a) ? targetsElement(elementName, b) : !targetsElement(elementName, b) && a === b;

export const layoutElementName = (program: SparkProgram | undefined, target: string): string | undefined => {
  let found: string | undefined;
  const visit = (value: unknown): void => {
    if (found !== undefined || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const node = value as Record<string, unknown>;
    if (node["kind"] === "element" && typeof node["tag"] === "string") {
      const classes = Array.isArray(node["classes"]) ? node["classes"].filter((c): c is string => typeof c === "string") : [];
      const name = [node["tag"], ...classes].join(" ");
      if (matchesSelector(name, target)) {
        found = name;
        return;
      }
    }
    for (const v of Object.values(node)) {
      visit(v);
    }
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    visit(Object.values(program?.sparkle?.[kind] ?? {}));
  }
  return found;
};
