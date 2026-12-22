import type { ImageState } from "../types/ImageState";
import type { Element } from "../classes/helpers/Element";

export function replacedPictures(
  image: Record<string, ImageState[]> = {},
  elementsOf: (target: string) => Element[],
): Set<Element> {
  const replaced = Object.keys(image).filter((target) =>
    image[target]?.some((event) => event.control === "hide" || event.assets?.length),
  );
  return new Set(replaced.flatMap(elementsOf));
}

export function losesOwnContent<Kind extends string>(
  root: Element,
  overwritten: Record<Kind, WeakSet<Element>>,
  held: Record<Kind, ReadonlySet<Element>>,
  needsRebuild: (kind: Kind, el: Element) => boolean,
): boolean {
  const kinds = Object.keys(overwritten) as Kind[];
  const loses = (el: Element): boolean =>
    kinds.some((kind) => overwritten[kind].has(el) && !held[kind].has(el) && needsRebuild(kind, el)) ||
    el.children.some(loses);
  return loses(root);
}
