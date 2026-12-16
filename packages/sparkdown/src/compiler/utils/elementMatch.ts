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
