import { STREAM_ATTRIBUTE, STREAM_RESERVED_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";

const STREAM = `[${STREAM_ATTRIBUTE}]`;

export const isStream = (el: Element): boolean => el.hasAttribute(STREAM_ATTRIBUTE);

export const streamEntries = (root: Element): HTMLElement[] =>
  [...(isStream(root) ? [root] : []), ...Array.from(root.querySelectorAll(STREAM))]
    .flatMap((stream) => Array.from(stream.children as HTMLCollectionOf<HTMLElement>))
    .filter((entry) => !entry.hasAttribute(STREAM_RESERVED_ATTRIBUTE));

export const holdsRoomOnly = ({ style }: HTMLElement): boolean =>
  style.getPropertyValue("visibility") === "hidden" && style.getPropertyPriority("visibility") === "";

export const shownEntries = (root: Element): HTMLElement[] =>
  streamEntries(root).filter((entry) => entry.getClientRects().length > 0 && !holdsRoomOnly(entry));
