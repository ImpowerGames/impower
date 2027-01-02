import {
  ALWAYS_OPEN_LAYOUTS,
  clearMarkOf,
  CONTENT_TAGS,
  isEmptyContent,
  kindOf,
  matchesSelector,
  writesContent,
  type ImageHolderEntry,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { ContentKind, ElementPlace } from "../inspect/LayoutCatalog";
import { pathKey } from "../navigation/layoutPaths";
import { sameLabels, type LineText, type UIState } from "../state/UIStateStore";
import { isPagePlace } from "../types/PageState";
import type { TextState } from "../types/TextState";
import type { LiveClears } from "./liveClears";
import { pageNames } from "./pageNames";
import { onlyAnimates, reachedPictures } from "./pictureSequence";
import { holdsWords } from "./streamTemplate";

interface DrawnPlace {
  place: ElementPlace;
  around?: DrawnPlace;
  layouts: readonly string[];
}

const LEAVES: Record<ContentKind, readonly string[]> = { text: ["text", "stroke"], image: ["image", "mask"] };

export const withParents = (entry: ImageHolderEntry): ImageHolderEntry[] => [
  entry,
  ...(entry.parent ? withParents(entry.parent) : []),
];

const layoutKeys = new WeakMap<readonly ImageHolderEntry[], readonly string[]>();

const layoutKeyOf = (entry: ImageHolderEntry): string =>
  pathKey([...new Set(withParents(entry).map(({ root }) => root.replace(/^layouts:/, "")))].reverse());

export const mountedEntries = (state: UIState, holders: readonly ImageHolderEntry[]): ImageHolderEntry[] => {
  const keys = layoutKeys.get(holders) ?? holders.map(layoutKeyOf);
  layoutKeys.set(holders, keys);
  const paths = [...ALWAYS_OPEN_LAYOUTS.map((name) => [name]), ...(state.layout ?? []).map(({ path }) => path)];
  const open = new Set(paths.flatMap((path) => path.map((_, index) => pathKey(path.slice(0, index + 1)))));
  return holders.filter((entry, index) => !entry.branch && open.has(keys[index]!));
};

const withChildren = (
  places: readonly ElementPlace[],
  around?: DrawnPlace,
  layouts: readonly string[] = [],
): DrawnPlace[] =>
  places.flatMap((place) => {
    const drawn = { place, around, layouts: place.layout === undefined ? layouts : [...layouts, place.layout] };
    return [drawn, ...withChildren(place.children, drawn, drawn.layouts)];
  });

const isLimited = ({ place: { limits } }: DrawnPlace): boolean => Boolean(limits?.variant ?? limits?.speaker);

const fits = ({ place: { limits } }: DrawnPlace, line: LineText): boolean =>
  (!limits?.variant || limits.variant === line.variant) && (!limits?.speaker || limits.speaker === line.speaker);

const passedBy = ({ layouts }: DrawnPlace, target: string, passed: readonly string[] | undefined): boolean =>
  target.split(" ")[0] !== "choice" && Boolean(passed?.includes(pathKey(layouts)));

const admits = (drawn: DrawnPlace, line: LineText, target: string): boolean =>
  fits(drawn, line) && !passedBy(drawn, target, line.passed);

const clearsEachLine = ({ place: { node } }: DrawnPlace): boolean => node !== undefined && clearMarkOf(node) === true;

const isNamed = ({ place: { name, written = name } }: DrawnPlace, target: string): boolean =>
  name === target || written === target;

const holdsContent = ({ place: { name } }: DrawnPlace): boolean =>
  Boolean(name?.split(" ").some((word) => CONTENT_TAGS.has(word)));

const answers = ({ place: { name, written = name }, layouts }: DrawnPlace, target: string, kind: ContentKind): boolean =>
  !isPagePlace(layouts.at(-1) ?? "", name ?? "") &&
  [written, ...(kind === "image" ? [name] : [])].some((words) => words !== undefined && matchesSelector(words, target));

const namedFirst = (candidates: readonly DrawnPlace[], target: string): DrawnPlace[] => {
  const named = candidates.filter((drawn) => isNamed(drawn, target));
  return named.length > 0 ? named : candidates.filter((drawn) => !holdsContent(drawn));
};

const reachedBy = (target: string, kind: ContentKind, drawn: readonly DrawnPlace[], line?: LineText): DrawnPlace[] => {
  const [name = target, index] = target.split("#");
  const candidates = drawn.filter((one) => answers(one, name, kind));
  if (index !== undefined) {
    return namedFirst(candidates, name).slice(Number(index), Number(index) + 1).filter((one) => !line || admits(one, line, target));
  }
  if (line) {
    return namedFirst(candidates.filter((one) => admits(one, line, target)), name);
  }
  const settled = candidates.some((one) => isNamed(one, name) && !isLimited(one));
  return candidates.filter((one) => isNamed(one, name) || (!settled && !holdsContent(one)));
};

const namesOf = ({ place: { node }, around, layouts }: DrawnPlace): string[] => {
  const kind = node && kindOf(node, layouts.at(-1));
  return [...(node ? [node.tag] : []), ...(kind ? [kind] : []), ...(around ? namesOf(around) : [])];
};

const holds = (node: ElementNode | undefined, kind: ContentKind): boolean => Boolean(node && LEAVES[kind].includes(node.tag));

type IsIn = (one: DrawnPlace, cleared: readonly string[] | undefined) => boolean;

const filledByText = (state: UIState, drawn: readonly DrawnPlace[], isIn: IsIn): DrawnPlace[] => {
  const texts = state.text ?? {};
  const writtenAt = (target: string): number => ownEntry(state.textWritten, target) ?? 0;
  const textFor = (target: string, one: DrawnPlace): TextState[] | undefined =>
    isLimited(one)
      ? ownEntry(state.lineText, target)?.findLast(
          (line) =>
            admits(one, line, target) &&
            (!clearsEachLine(one) || sameLabels(line, state.line)) &&
            !isIn(one, line.emptied) &&
            reachedBy(target, "text", drawn, line).includes(one),
        )?.text
      : ownEntry(texts, target);
  const reached = new Map(
    [...new Set([...Object.keys(texts), ...Object.keys(state.lineText ?? {})])].map((target) => [
      target,
      reachedBy(target, "text", drawn).filter(
        (one) => isLimited(one) || !passedBy(one, target, ownEntry(state.textPassed, target)),
      ),
    ]),
  );
  const newest = new Map<DrawnPlace, number>();
  for (const [target, places] of reached) {
    places.forEach((one) => newest.set(one, Math.max(newest.get(one) ?? -Infinity, writtenAt(target))));
  }
  return [...reached].flatMap(([target, places]) => {
    if (!ownEntry(texts, target)?.length) {
      return [];
    }
    const written = writtenAt(target);
    const clearedSince = Object.entries(state.textCleared ?? {}).flatMap(([key, at]) => (at > written ? [key] : []));
    return places.filter((one) => {
      const shown = written === newest.get(one) && !isIn(one, clearedSince) ? textFor(target, one) : undefined;
      return shown !== undefined && (!clearsEachLine(one) || holdsWords(shown));
    });
  });
};

export type DrawnReads = Pick<LiveClears, "drawnTree" | "placeKeys" | "waits">;

export const contentNames = (state: UIState, clears: DrawnReads, styled: ReadonlySet<string>): string[] => {
  const onPage = pageNames(state.page);
  const drawn = withChildren(clears.drawnTree(state.layout ?? []));
  const keys = clears.placeKeys(drawn.map(({ place }) => place));
  const isIn: IsIn = ({ place }, cleared) => Boolean(cleared?.length && keys.get(place)?.some((key) => cleared.includes(key)));
  const withContent = (kind: ContentKind, one: DrawnPlace): string[] => [
    ...namesOf(one),
    ...one.place.children.flatMap(({ node }) => (node && holds(node, kind) ? [node.tag] : [])),
  ];
  const pictured = (target: string): DrawnPlace[] =>
    reachedBy(target, "image", drawn).filter((one) => !isIn(one, state.pictureCleared));
  const picturesIn = (one: DrawnPlace): DrawnPlace[] =>
    [one, ...drawn.filter(({ around }) => around === one)].filter(({ place: { node } }) => holds(node, "image"));
  const { hidden } = reachedPictures(state.image, (target) => pictured(target).flatMap(picturesIn));
  const page = onPage.length > 0 ? drawn.find(({ place: { name = "" }, layouts }) => isPagePlace(layouts.at(-1) ?? "", name)) : undefined;
  const texts = filledByText(state, drawn, isIn);
  const filled = new Set([
    ...texts,
    ...Object.entries(state.image ?? {}).flatMap(([target, events]) => (onlyAnimates(events) ? [] : pictured(target))),
  ]);
  const cleared = [...(state.pictureCleared ?? []), ...Object.keys(state.textCleared ?? {})];
  const waits = (one: DrawnPlace): boolean => {
    const { node } = one.place;
    const live = node !== undefined && clearMarkOf(node) === "live";
    return clears.waits(one.place) || (live && (isIn(one, cleared) || (isLimited(one) && node.children.some(isEmptyContent))));
  };
  const isStyled = (node: ElementNode, layout: string | undefined): boolean =>
    [node.tag, kindOf(node, layout)].some((name) => name !== undefined && styled.has(name));
  const isOpen = (one: DrawnPlace): boolean => {
    const { place: { node }, around, layouts } = one;
    return (!node || !waits(one) || filled.has(one) || isStyled(node, layouts.at(-1))) && (!around || isOpen(around));
  };
  const written = drawn.filter((one) => one.place.node && writesContent(one.place.node) && !hidden.has(one));
  return [
    ...texts.flatMap((one) => withContent("text", one)),
    ...[...reachedPictures(state.image, pictured).shown].flatMap((one) => withContent("image", one)),
    ...written.filter(isOpen).flatMap(namesOf),
    ...(page ? [...onPage, ...namesOf(page)] : []),
  ];
};
