import {
  ALWAYS_OPEN_LAYOUTS,
  IMAGE_HOLDER_TREE,
  matchesStyleSubject,
  NO_LINE_LABEL,
  type ImageHolderEntry,
  type StyleImageConditions,
  type StyleSubject,
  type StyleSubjectTree,
} from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import { pathKey } from "../navigation/layoutPaths";
import type { LineLabels, UIState } from "../state/UIStateStore";
import { isPagePlace, PAGE, PAGE_SCROLLER } from "../types/PageState";
import { pageNames } from "./pageNames";
import { reachedPictures } from "./pictureSequence";

export interface StyleImageSubject {
  subject: StyleSubject;
  conditions: StyleImageConditions;
}

const ELEMENT_SUBJECT_TREE: StyleSubjectTree<Element> = {
  words: (element) => element.name.split(" "),
  parent: (element) => element.parent ?? undefined,
  previousSiblings: (element) => {
    const siblings = element.parent?.children ?? [];
    return siblings.slice(0, Math.max(0, siblings.indexOf(element))).reverse();
  },
};

export const matchesElement = (subject: StyleSubject, element: Element): boolean =>
  matchesStyleSubject(subject, element, ELEMENT_SUBJECT_TREE);

export const styleImageTarget = (element: Element): string => element.name.split(" ")[0] || element.name;

export const styleConditionKeys = (conditions: StyleImageConditions): string[] => [
  ...(conditions.showing ?? []).map((name) => `showing:${name}`),
  ...(conditions.variant ?? []).map((name) => `variant:${name}`),
  ...(conditions.speaker ?? []).map((name) => `speaker:${name}`),
];

export const styleConditionTruth = (
  keys: ReadonlySet<string>,
  line: LineLabels | undefined,
  showing: () => ReadonlySet<string>,
): Record<string, boolean> => {
  const truth: Record<string, boolean> = {};
  const names = [...keys].some((key) => key.startsWith("showing:")) ? showing() : undefined;
  for (const key of keys) {
    const [kind, name] = key.split(/:(.*)/s) as [string, string];
    if (kind === "showing") {
      truth[key] = Boolean(names?.has(name));
    } else {
      const label = kind === "variant" ? line?.variant : line?.speaker;
      truth[key] = name === NO_LINE_LABEL ? !label : label === name;
    }
  }
  return truth;
};

const targetElementName = (target: string): string => {
  const word = target.split(" ")[0] ?? target;
  return word.split("#")[0] ?? word;
};

export const targetIndex = (target: string): number | undefined => {
  const index = target.includes("#") ? Number(target.split("#")[1]) : NaN;
  return Number.isInteger(index) ? index : undefined;
};

const withParents = (entry: ImageHolderEntry): ImageHolderEntry[] => [
  entry,
  ...(entry.parent ? withParents(entry.parent) : []),
];

const elementNames = (entries: readonly ImageHolderEntry[]): string[] =>
  entries.flatMap(withParents).flatMap(({ words: [tag], kind }) => [tag, kind].filter((name) => name !== undefined));

const showsStylePicture = (entry: ImageHolderEntry, always: readonly StyleImageSubject[]): boolean =>
  entry.holds &&
  (entry.inline === "shows" ||
    (entry.inline === undefined && always.some(({ subject }) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE))));

const showsWrittenContent = (entry: ImageHolderEntry, filled: ReadonlySet<string>): boolean =>
  entry.written &&
  withParents(entry).every(({ waits, words, kind }) => !waits || [...words, kind].some((name) => name && filled.has(name)));

export interface HolderPaths {
  pathAt(place: string, holder: ImageHolderEntry): string | undefined;
  drawn(target: string): readonly string[] | undefined;
}

const NO_PATHS: HolderPaths = { pathAt: () => undefined, drawn: () => undefined };

const entryPath = (entry: string): string => entry.split("|")[0]!;

const ownPicture = ({ words: [tag] }: ImageHolderEntry): boolean => tag === "image" || tag === "mask";

const pageHolder = (
  layouts: readonly (readonly [place: string, name: string])[],
  holders: readonly ImageHolderEntry[],
  paths: HolderPaths,
): ImageHolderEntry | undefined => {
  const places = layouts.flatMap(([place, name]) => (name === PAGE_SCROLLER ? [place] : []));
  const pages = places.flatMap((place) =>
    holders
      .filter(({ root, words }) => root === `layouts:${PAGE_SCROLLER}` && isPagePlace(PAGE_SCROLLER, words.join(" ")))
      .map((entry) => ({ entry, path: paths.pathAt(place, entry) })),
  );
  const drawn = pages.length > 0 ? (paths.drawn(PAGE) ?? []).map(entryPath) : [];
  return drawn.flatMap((path) => pages.filter((page) => page.path === path))[0]?.entry;
};

export const savedShowingNames = (
  state: UIState,
  subjects: readonly StyleImageSubject[],
  holders: readonly ImageHolderEntry[],
  paths: HolderPaths = NO_PATHS,
): Set<string> => {
  const layouts = new Map([
    ...ALWAYS_OPEN_LAYOUTS.map((name) => [`layout:${name}`, name] as const),
    ...(state.layout ?? []).flatMap(({ path }) => path.map((name, index) => [`layout:${pathKey(path.slice(0, index + 1))}`, name] as const)),
  ]);
  const names = new Set<string>(layouts.values());
  const filled = new Set<string>();
  for (const [target, written] of Object.entries(state.text ?? {})) {
    if (written?.some((text) => text.text)) {
      names.add(targetElementName(target));
      filled.add(targetElementName(target));
    }
  }
  const drawn = new Map(
    Object.keys(state.image ?? {}).map((target) => [target, paths.drawn(target) ?? [targetElementName(target)]]),
  );
  const pictures = reachedPictures(state.image, (target) => drawn.get(target)!);
  for (const [target, events] of Object.entries(state.image ?? {})) {
    if (drawn.get(target)!.some((entry) => pictures.shown.has(entry))) {
      names.add(targetElementName(target));
    }
    if (events?.some((event) => event.assets?.length)) {
      filled.add(targetElementName(target));
    }
  }
  const standing = [...layouts].map(([place, name]) => ({
    place,
    entries: holders.filter((entry) => !entry.branch && entry.root === `layouts:${name}`),
  }));
  const mounted = standing.flatMap(({ entries }) => entries);
  const always = subjects.filter(({ conditions }) => conditions.always);
  for (const name of elementNames(mounted.filter((entry) => showsStylePicture(entry, always)))) {
    names.add(name);
    filled.add(name);
  }
  const hidden = new Set([...pictures.hidden].map(entryPath));
  const hides = (place: string, entry: ImageHolderEntry) =>
    ownPicture(entry) && [entry, entry.parent].some((holder) => {
      const path = holder && paths.pathAt(place, holder);
      return path !== undefined && hidden.has(path);
    });
  const written = standing.flatMap(({ place, entries }) =>
    entries.filter((entry) => showsWrittenContent(entry, filled) && !hides(place, entry)),
  );
  for (const name of elementNames(written)) {
    names.add(name);
  }
  const onPage = pageNames(state.page);
  const page = onPage.length > 0 ? pageHolder([...layouts], holders, paths) : undefined;
  if (page) {
    [...onPage, ...elementNames([page])].forEach((name) => names.add(name));
  }
  return names;
};
