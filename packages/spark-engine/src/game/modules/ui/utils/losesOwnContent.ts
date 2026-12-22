import type { Element } from "../classes/helpers/Element";

export function losesOwnContent<Kind extends string>(
  root: Element,
  own: Record<Kind, ReadonlySet<string>>,
  overwritten: Record<Kind, WeakSet<Element>>,
  held: Record<Kind, ReadonlySet<Element>>,
  pathOf: (el: Element) => string | undefined,
): boolean {
  const kinds = (Object.keys(own) as Kind[]).filter((kind) => own[kind].size > 0);
  const loses = (el: Element): boolean =>
    kinds.some((kind) => overwritten[kind].has(el) && !held[kind].has(el) && own[kind].has(pathOf(el) ?? "")) ||
    el.children.some(loses);
  return kinds.length > 0 && loses(root);
}
