import {
  ALWAYS_OPEN_LAYOUTS,
  CONTENT_TAG,
  CONTENT_TAGS,
  matchesSelector,
  TEMPLATED_TAGS,
  type ImageHolderEntry,
} from "@impower/sparkdown/src/compiler/syntax";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { ContentKind } from "../inspect/LayoutCatalog";
import { pathKey, topOf } from "../navigation/layoutPaths";
import { sameLabels, type LineLabels, type UIState } from "../state/UIStateStore";
import { isPagePlace } from "../types/PageState";
import type { LiveClears } from "./liveClears";
import { pictureShown } from "./pictureSequence";

export interface PlacedEntry {
  entry: ImageHolderEntry;
  name: string;
  layout: string;
  layoutRoot: boolean;
  takesLines: boolean;
  content: ImageHolderEntry[];
}

const LEAVES: Record<ContentKind, readonly string[]> = { text: ["text", "stroke"], image: ["image", "mask"] };

export const withParents = (entry: ImageHolderEntry): ImageHolderEntry[] => [
  entry,
  ...(entry.parent ? withParents(entry.parent) : []),
];

const layoutPathOf = (around: readonly ImageHolderEntry[]): string[] =>
  [...new Set(around.map(({ root }) => root))].reverse().map((root) => root.replace(/^layouts:/, ""));

const placedByTop = new WeakMap<readonly ImageHolderEntry[], ReadonlyMap<string, readonly PlacedEntry[]>>();

const placedIn = (holders: readonly ImageHolderEntry[]): ReadonlyMap<string, readonly PlacedEntry[]> => {
  const known = placedByTop.get(holders);
  if (known) {
    return known;
  }
  const elements = new Set(holders);
  const placed = new Map<ImageHolderEntry, PlacedEntry>();
  const tops = new Map<string, PlacedEntry[]>();
  const place = (entry: ImageHolderEntry): PlacedEntry => {
    const found = placed.get(entry);
    if (found) {
      return found;
    }
    if (entry.parent) {
      place(entry.parent).content.push(entry);
    }
    const around = withParents(entry);
    const path = layoutPathOf(around);
    const name = entry.words.join(" ");
    const layoutRoot = !elements.has(entry);
    const added: PlacedEntry = {
      entry,
      name,
      layout: pathKey(path),
      layoutRoot,
      takesLines:
        !around.some(({ words: [tag] }) => tag !== undefined && TEMPLATED_TAGS.has(tag)) &&
        (layoutRoot || !isPagePlace(path.at(-1)!, name)),
      content: [],
    };
    placed.set(entry, added);
    const top = topOf(path);
    tops.set(top, [...(tops.get(top) ?? []), added]);
    return added;
  };
  holders.forEach(place);
  placedByTop.set(holders, tops);
  return tops;
};

export const openEntries = (state: UIState, holders: readonly ImageHolderEntry[]): PlacedEntry[] => {
  const paths = [...ALWAYS_OPEN_LAYOUTS.map((name) => [name]), ...(state.layout ?? []).map(({ path }) => path)];
  const open = new Set(paths.flatMap((path) => path.map((_, index) => pathKey(path.slice(0, index + 1)))));
  const tops = placedIn(holders);
  return [...new Set(paths.map(topOf))].flatMap((top) => (tops.get(top) ?? []).filter(({ layout }) => open.has(layout)));
};

const isNamed = ({ name, entry }: PlacedEntry, target: string): boolean => name === target || entry.line === target;

const answers = ({ name, entry, layoutRoot }: PlacedEntry, target: string, kind: ContentKind): boolean =>
  matchesSelector(entry.line, target) ||
  (kind === "image" && !layoutRoot && entry.words[0] !== CONTENT_TAG && matchesSelector(name, target));

const reachedBy = (target: string, kind: ContentKind, open: readonly PlacedEntry[]): PlacedEntry[] => {
  const [name = target, index] = target.split("#");
  const matches = open.filter((placed) => placed.takesLines && answers(placed, name, kind));
  const candidates = matches.filter(
    ({ layoutRoot, layout }) => !layoutRoot || !matches.some((other) => !other.layoutRoot && other.layout === layout),
  );
  const named = candidates.filter((placed) => isNamed(placed, name));
  const settled = index === undefined ? named.some(({ entry }) => !entry.limits) : named.length > 0;
  const others = candidates.filter(
    (placed) => !named.includes(placed) && !placed.entry.words.some((word) => CONTENT_TAGS.has(word)),
  );
  const reached = settled ? named : [...named, ...others];
  return index === undefined ? reached : reached.slice(Number(index), Number(index) + 1);
};

const fits = (limits: LineLabels, line: LineLabels): boolean =>
  (!limits.variant || limits.variant === line.variant) && (!limits.speaker || limits.speaker === line.speaker);

const holdsText = (state: UIState, target: string, { entry, layout }: PlacedEntry): boolean => {
  const { limits, clears } = entry;
  if (limits) {
    return (ownEntry(state.lineText, target) ?? []).some(
      (line) =>
        line.text.some(({ text }) => text) &&
        fits(limits, line) &&
        (clears !== true || sameLabels(line, state.line)) &&
        !(clears === "live" && line.emptied?.length),
    );
  }
  return target.split(" ")[0] === "choice" || !ownEntry(state.textPassed, target)?.includes(layout);
};

const elementPath = (key: string): string => key.split("|")[0] ?? key;

const pictureCleared = (state: UIState, target: string, clears: Pick<LiveClears, "elementPaths">): boolean => {
  const emptied = new Set(state.pictureCleared?.map(elementPath));
  return emptied.size > 0 && clears.elementPaths("image", target).some((path) => emptied.has(path));
};

const textCleared = (state: UIState, target: string, clears: Pick<LiveClears, "elementPaths">): boolean => {
  const written = ownEntry(state.textWritten, target) ?? 0;
  const emptied = new Set(
    Object.entries(state.textCleared ?? {}).flatMap(([key, at]) => (at > written ? [elementPath(key)] : [])),
  );
  return emptied.size > 0 && clears.elementPaths("text", target).some((path) => emptied.has(path));
};

export const filledEntries = (
  state: UIState,
  open: readonly PlacedEntry[],
  clears: Pick<LiveClears, "elementPaths">,
): ImageHolderEntry[] => {
  const withContent = (kind: ContentKind, { entry, content }: PlacedEntry): ImageHolderEntry[] => [
    entry,
    ...content.filter(({ words }) => words.some((word) => LEAVES[kind].includes(word))),
  ];
  const texts = Object.entries(state.text ?? {}).flatMap(([target, written]) => {
    if (!written?.some(({ text }) => text)) {
      return [];
    }
    const cleared = textCleared(state, target, clears);
    return reachedBy(target, "text", open).filter((placed) => !(cleared && placed.entry.clears) && holdsText(state, target, placed));
  });
  const pictures = Object.entries(state.image ?? {}).flatMap(([target, events]) => {
    if (!pictureShown(events)) {
      return [];
    }
    const cleared = pictureCleared(state, target, clears);
    return reachedBy(target, "image", open).filter(({ entry }) => !(cleared && entry.clears));
  });
  return [...texts.flatMap((placed) => withContent("text", placed)), ...pictures.flatMap((placed) => withContent("image", placed))];
};
