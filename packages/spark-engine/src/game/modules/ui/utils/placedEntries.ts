import {
  clearMarkOf,
  CONTENT_TAGS,
  inlineImage,
  isEmptyContent,
  kindOf,
  matchesSelector,
  matchesStyleSubject,
  writesContent,
  type StyleSubject,
  type StyleSubjectTree,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { ContentKind, ElementPlace } from "../inspect/LayoutCatalog";
import { pathKey } from "../navigation/layoutPaths";
import { sameLabels, type ClearShownBy, type LineText, type UIState } from "../state/UIStateStore";
import type { ImageState } from "../types/ImageState";
import { isPagePlace } from "../types/PageState";
import type { TextState } from "../types/TextState";
import type { LiveClears } from "./liveClears";
import { pageNames } from "./pageNames";
import { recordPictures } from "./pictureRecords";
import { onlyAnimates, pictureShown, reachedPictures } from "./pictureSequence";
import { holdsWords } from "./streamTemplate";

interface DrawnPlace {
  place: ElementPlace;
  around?: DrawnPlace;
  before?: DrawnPlace;
  layouts: readonly string[];
}

const LEAVES: Record<ContentKind, readonly string[]> = { text: ["text", "stroke"], image: ["image", "mask"] };

const withChildren = (
  places: readonly ElementPlace[],
  around?: DrawnPlace,
  layouts: readonly string[] = [],
): DrawnPlace[] => {
  let before: DrawnPlace | undefined;
  const siblings = places.map((place) => {
    before = { place, around, before, layouts: place.layout === undefined ? layouts : [...layouts, place.layout] };
    return before;
  });
  return [...siblings, ...siblings.flatMap((one) => withChildren(one.place.children, one, one.layouts))];
};

const wordsOf = ({ place: { node, layout } }: DrawnPlace): string[] =>
  node ? [node.tag, ...node.classes] : layout === undefined ? [] : [layout];

const earlier = ({ before }: DrawnPlace): DrawnPlace[] =>
  before ? [...(wordsOf(before).length > 0 ? [before] : []), ...earlier(before)] : [];

const DRAWN_TREE: StyleSubjectTree<DrawnPlace> = {
  words: wordsOf,
  parent: ({ around }) => around,
  previousSiblings: earlier,
};

export interface StyleImageRule {
  subject: StyleSubject;
  always: boolean;
  tested: readonly string[];
}

const styleRulesOf = (one: DrawnPlace, drawn: readonly DrawnPlace[], rules: readonly StyleImageRule[]): StyleImageRule[] =>
  drawn.some((inner) => inner.around === one && wordsOf(inner).includes("image"))
    ? rules.filter(({ subject }) => matchesStyleSubject(subject, one, DRAWN_TREE))
    : [];

const showsStylePicture = ({ place: { node } }: DrawnPlace, rules: readonly StyleImageRule[]): boolean => {
  const inline = node && inlineImage(node);
  return inline === undefined ? rules.some(({ always }) => always) : inline === "shows";
};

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

const scriptPictureOn = (
  one: DrawnPlace,
  { image = {}, styleImageNames }: UIState,
  drawn: readonly DrawnPlace[],
  rules: readonly StyleImageRule[],
  isIn: IsIn,
): ImageState[] | "ended" | undefined => {
  const [name = ""] = wordsOf(one);
  const reaches = (target: string): boolean => reachedBy(target, "image", drawn).includes(one);
  const holds = Object.entries(ownEntry(styleImageNames, name)?.holds ?? {})
    .map(([index, changed]) => ({ target: index === "*" ? name : `${name}#${index}`, changed }))
    .filter(({ target }) => reaches(target));
  const latest = holds.find(({ target }) => target !== name) ?? holds[0];
  if (!latest) {
    return undefined;
  }
  const written = Object.entries(image).filter(([target]) => target.split("#")[0] === name && reaches(target));
  if (written.length === 0 || rules.some(({ tested }) => tested.some((condition) => latest.changed.includes(condition))) || isIn(one, latest.changed)) {
    return "ended";
  }
  return written.reduce<ImageState[]>(
    (shows, [target, events]) => recordPictures(shows, target === latest.target ? events : events.filter(({ assets }) => !assets?.length)),
    [],
  );
};

export type DrawnReads = Pick<LiveClears, "contentSlots" | "drawnTree" | "placeKeys" | "waits">;

type ConditionHolds = (condition: string, names: readonly string[]) => boolean;

export const contentNames = (
  state: UIState,
  clears: DrawnReads,
  rules: readonly StyleImageRule[],
  conditionHolds: ConditionHolds,
): string[] => {
  const onPage = pageNames(state.page);
  const drawn = withChildren(clears.drawnTree(state.layout ?? []));
  const keys = clears.placeKeys(drawn.map(({ place }) => place));
  const isIn: IsIn = ({ place }, cleared) => Boolean(cleared?.length && keys.get(place)?.some((key) => cleared.includes(key)));
  const withContent = (kind: ContentKind, one: DrawnPlace): string[] => [
    ...namesOf(one),
    ...one.place.children.flatMap(({ node }) => (node && holds(node, kind) ? [node.tag] : [])),
  ];
  const styled = new Set<DrawnPlace>();
  const scripted = new Map<DrawnPlace, ImageState[]>();
  const conditional = new Map<DrawnPlace, string[]>();
  for (const one of drawn) {
    const own = styleRulesOf(one, drawn, rules);
    if (own.length === 0) {
      continue;
    }
    const shows = isIn(one, state.pictureCleared) ? undefined : scriptPictureOn(one, state, drawn, own, isIn);
    if (shows) {
      scripted.set(one, shows === "ended" ? [] : shows);
    }
    if (Array.isArray(shows)) {
      continue;
    }
    if (showsStylePicture(one, own)) {
      styled.add(one);
    } else if (shows && !(one.place.node && inlineImage(one.place.node))) {
      conditional.set(one, own.flatMap(({ tested }) => tested));
    }
  }
  const pictured = (target: string): DrawnPlace[] =>
    reachedBy(target, "image", drawn).filter((one) => !isIn(one, state.pictureCleared));
  const picturesIn = (one: DrawnPlace): DrawnPlace[] =>
    [one, ...drawn.filter(({ around }) => around === one)].filter(({ place: { node } }) => holds(node, "image"));
  const { hidden } = reachedPictures(state.image, (target) => pictured(target).flatMap(picturesIn));
  const { shown } = reachedPictures(state.image, (target) => pictured(target).filter((one) => !scripted.has(one)));
  const page = onPage.length > 0 ? drawn.find(({ place: { name = "" }, layouts }) => isPagePlace(layouts.at(-1) ?? "", name)) : undefined;
  const texts = filledByText(state, drawn, isIn);
  const clearShown = Object.entries(state.clearShown ?? {});
  const shownBy = (one: DrawnPlace): ClearShownBy | undefined => clearShown.find(([key]) => isIn(one, [key]))?.[1];
  const taken = reachedPictures(state.image, pictured).hidden;
  const marked = ({ place: { node } }: DrawnPlace): boolean => Boolean(node && clearMarkOf(node));
  const filled = new Set([
    ...texts,
    ...styled,
    ...Object.entries(state.image ?? {}).flatMap(([target, events]) => (onlyAnimates(events) ? [] : pictured(target).filter((one) => !(marked(one) && taken.has(one))))),
  ]);
  const cleared = [...(state.pictureCleared ?? []), ...Object.keys(state.textCleared ?? {})];
  const slots = new Set([...clears.contentSlots()].flatMap((slot) => reachedBy(slot, "text", drawn)));
  const waits = (one: DrawnPlace): boolean => {
    const { node } = one.place;
    const live = node !== undefined && clearMarkOf(node) === "live";
    const shown = shownBy(one);
    return clears.waits(one.place, slots.has(one), shown) || (live && !shown && (isIn(one, cleared) || (isLimited(one) && node.children.some(isEmptyContent))));
  };
  const isOpen = (one: DrawnPlace): boolean => (!waits(one) || filled.has(one)) && (!one.around || isOpen(one.around));
  const written = drawn.filter((one) => one.place.node && writesContent(one.place.node) && !hidden.has(one));
  const scriptShown = [...shown, ...[...scripted].flatMap(([one, shows]) => (pictureShown(shows) ? [one] : []))];
  const names = (): string[] => [
    ...texts.filter(isOpen).flatMap((one) => withContent("text", one)),
    ...[...scriptShown, ...styled].filter(isOpen).flatMap((one) => withContent("image", one)),
    ...written.filter(isOpen).flatMap(namesOf),
    ...(page && isOpen(page) ? [...onPage, ...namesOf(page)] : []),
  ];
  for (;;) {
    const found = names();
    const starting = [...conditional].filter(([, tested]) => tested.some((condition) => conditionHolds(condition, found)));
    if (starting.length === 0) {
      return found;
    }
    for (const [one] of starting) {
      conditional.delete(one);
      styled.add(one);
      filled.add(one);
    }
  }
};
