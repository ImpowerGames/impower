import { STREAM_RESERVED_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";

const FOLLOWED = '[data-follow="end"]';

const childrenOf = (el: Element): HTMLElement[] => Array.from(el.children as HTMLCollectionOf<HTMLElement>);

export const isStream = (el: Element): boolean => el.matches(FOLLOWED) && !childrenOf(el).some((child) => child.matches(FOLLOWED));

export const streamEntries = (root: Element): HTMLElement[] =>
  [...(root.matches(FOLLOWED) ? [root] : []), ...Array.from(root.querySelectorAll(FOLLOWED))]
    .filter(isStream)
    .flatMap(childrenOf)
    .filter((entry) => !entry.hasAttribute(STREAM_RESERVED_ATTRIBUTE));
