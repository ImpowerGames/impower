import type { Element } from "../classes/helpers/Element";
import { isWithin } from "../tree/ElementTree";
import type { Departure, PictureExit, PresenceRecord } from "./Presence";

export const outermostIn = (root: Element, held: { has(element: Element): boolean }): Element[] =>
  held.has(root) ? [root] : root.children.flatMap((child) => outermostIn(child, held));

export const returnsWithin = (element: Element | null, motions: ReadonlyMap<Element, PresenceRecord>): boolean =>
  element !== null && (motions.has(element) ? Boolean(motions.get(element)!.returns) : returnsWithin(element.parent, motions));

export const onceGone = (departures: readonly Departure[], work: (cut?: boolean) => void): void => {
  const left = new Set(departures);
  for (const departure of departures) {
    (departure.gone ??= []).push((cut) => {
      left.delete(departure);
      if (left.size === 0) {
        work(cut);
      }
    });
  }
};

export const exitsIn = (exits: Iterable<PictureExit>, roots: readonly Element[]): PictureExit[] =>
  [...exits].filter(({ elements }) => elements.some((el) => roots.some((root) => isWithin(el, root))));

export const cutExits = (exits: Set<PictureExit>, drops: (element: Element) => boolean): boolean => {
  let dropped = false;
  const cut: PictureExit[] = [];
  for (const exit of exits) {
    const kept = exit.elements.filter((el) => !drops(el));
    if (kept.length === exit.elements.length) {
      continue;
    }
    dropped = true;
    if (kept.length === 0) {
      exits.delete(exit);
      cut.push(exit);
    } else {
      exit.elements = kept;
    }
  }
  if (cut.some(({ gone }) => gone)) {
    queueMicrotask(() => cut.forEach(({ gone }) => gone?.forEach((work) => work(true))));
  }
  return dropped;
};
