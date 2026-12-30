import type { Element } from "../classes/helpers/Element";

export const namesOf = ({ name }: Element): string[] => name.split(" ").filter(Boolean);

export const namesWithin = (element: Element): string[] => [...namesOf(element), ...element.children.flatMap(namesWithin)];

export const namesAround = (element: Element | null): string[] =>
  element ? [...namesOf(element), ...namesAround(element.parent)] : [];
