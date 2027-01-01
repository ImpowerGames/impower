import {
  ALWAYS_OPEN_LAYOUTS,
  clearMarkOf,
  CONTENT_TAGS,
  kindOf,
  matchesSelector,
  type ImageHolderEntry,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { ContentKind, ElementPlace } from "../inspect/LayoutCatalog";
import { pathKey } from "../navigation/layoutPaths";
import { sameLabels, type LineText, type UIState } from "../state/UIStateStore";
import { isPagePlace } from "../types/PageState";
import type { LiveClears } from "./liveClears";
import { pictureShown } from "./pictureSequence";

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

const limitOf = ({ place: { node } }: DrawnPlace, key: "variant" | "speaker"): string | undefined => {
  const prop = node && ownEntry(node.props, key);
  return prop?.kind === "literal" && prop.value !== "" ? String(prop.value) : undefined;
};

const isLimited = (drawn: DrawnPlace): boolean => Boolean(limitOf(drawn, "variant") ?? limitOf(drawn, "speaker"));

const fits = (drawn: DrawnPlace, line: LineText): boolean =>
  (["variant", "speaker"] as const).every((key) => {
    const limit = limitOf(drawn, key);
    return limit === undefined || limit === line[key];
  });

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
    return namedFirst(candidates, name).slice(Number(index), Number(index) + 1).filter((one) => !line || fits(one, line));
  }
  if (line) {
    return namedFirst(candidates.filter((one) => fits(one, line)), name);
  }
  const settled = candidates.some((one) => isNamed(one, name) && !isLimited(one));
  return candidates.filter((one) => isNamed(one, name) || (!settled && !holdsContent(one)));
};

const namesOf = ({ place: { node }, around, layouts }: DrawnPlace): string[] => {
  const kind = node && kindOf(node, layouts.at(-1));
  return [...(node ? [node.tag] : []), ...(kind ? [kind] : []), ...(around ? namesOf(around) : [])];
};

const holds = (node: ElementNode | undefined, kind: ContentKind): boolean => Boolean(node && LEAVES[kind].includes(node.tag));

const clearedSince = (state: UIState, target: string): Set<string> => {
  const written = ownEntry(state.textWritten, target) ?? 0;
  return new Set(Object.entries(state.textCleared ?? {}).flatMap(([key, at]) => (at > written ? [key] : [])));
};

export const filledNames = (state: UIState, clears: Pick<LiveClears, "drawnTree" | "placeKeys">): string[] => {
  const texts = Object.entries(state.text ?? {}).filter(([, written]) => written?.some(({ text }) => text));
  const pictures = Object.entries(state.image ?? {}).filter(([, events]) => pictureShown(events));
  if (texts.length === 0 && pictures.length === 0) {
    return [];
  }
  const drawn = withChildren(clears.drawnTree(state.layout ?? []));
  const keys = clears.placeKeys(drawn.map(({ place }) => place));
  const isIn = ({ place }: DrawnPlace, cleared: ReadonlySet<string>): boolean =>
    cleared.size > 0 && Boolean(keys.get(place)?.some((key) => cleared.has(key)));
  const showsLine = (one: DrawnPlace, target: string): boolean =>
    (ownEntry(state.lineText, target) ?? []).some(
      (line) =>
        line.text.some(({ text }) => text) &&
        reachedBy(target, "text", drawn, line).includes(one) &&
        (!one.place.node || clearMarkOf(one.place.node) !== true || sameLabels(line, state.line)) &&
        !isIn(one, new Set(line.emptied)),
    );
  const showsText = (one: DrawnPlace, target: string): boolean =>
    isLimited(one)
      ? showsLine(one, target)
      : target.split(" ")[0] === "choice" || !ownEntry(state.textPassed, target)?.includes(pathKey(one.layouts));
  const withContent = (kind: ContentKind, one: DrawnPlace): string[] => [
    ...namesOf(one),
    ...one.place.children.flatMap(({ node }) => (node && holds(node, kind) ? [node.tag] : [])),
  ];
  const emptied = new Set(state.pictureCleared);
  return [
    ...texts.flatMap(([target]) => {
      const cleared = clearedSince(state, target);
      return reachedBy(target, "text", drawn)
        .filter((one) => !isIn(one, cleared) && showsText(one, target))
        .flatMap((one) => withContent("text", one));
    }),
    ...pictures.flatMap(([target]) =>
      reachedBy(target, "image", drawn)
        .filter((one) => !isIn(one, emptied))
        .flatMap((one) => withContent("image", one)),
    ),
  ];
};
