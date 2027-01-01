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
import type { LineLabels, UIState } from "../state/UIStateStore";
import type { LiveClears } from "./liveClears";
import { drawnContent, mountedEntries, waitingIn, withParents } from "./placedEntries";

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

const elementNames = (entries: readonly ImageHolderEntry[]): string[] =>
  entries.flatMap(withParents).flatMap(({ words: [tag], kind }) => [tag, kind].filter((name) => name !== undefined));

const showsStylePicture = (entry: ImageHolderEntry, always: readonly StyleImageSubject[]): boolean =>
  entry.holds &&
  (entry.inline === "shows" ||
    (entry.inline === undefined && always.some(({ subject }) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE))));

const showsWrittenContent = (
  entry: ImageHolderEntry,
  filled: ReadonlySet<string>,
  waiting: ReturnType<typeof waitingIn>,
): boolean =>
  entry.written &&
  withParents(entry).every(({ node, words, kind }) => !node || !waiting.has(node) || [...words, kind].some((name) => name && filled.has(name)));

export const savedShowingNames = (
  state: UIState,
  subjects: readonly StyleImageSubject[],
  holders: readonly ImageHolderEntry[],
  clears: Pick<LiveClears, "drawnTree" | "placeKeys">,
): Set<string> => {
  const layouts = [...ALWAYS_OPEN_LAYOUTS, ...(state.layout ?? []).flatMap(({ path }) => path)];
  const mounted = mountedEntries(state, holders);
  const always = subjects.filter(({ conditions }) => conditions.always);
  const styled = new Set(elementNames(mounted.filter((entry) => showsStylePicture(entry, always))));
  const content = drawnContent(state, clears, holders, styled);
  const names = new Set<string>([...layouts, ...styled, ...content.names]);
  const filled = new Set<string>(styled);
  for (const [target, written] of Object.entries(state.text ?? {})) {
    if (written?.some((text) => text.text)) {
      filled.add(targetElementName(target));
    }
  }
  for (const [target, events] of Object.entries(state.image ?? {})) {
    if (events?.some((event) => event.assets?.length)) {
      filled.add(targetElementName(target));
    }
  }
  const waiting = waitingIn(holders);
  for (const name of elementNames(mounted.filter((entry) => showsWrittenContent(entry, filled, waiting) && !content.hides(entry)))) {
    names.add(name);
  }
  return names;
};
