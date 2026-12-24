import {
  IMAGE_HOLDER_TREE,
  matchesStyleSubject,
  type ImageHolderEntry,
  type StyleImageConditions,
  type StyleSubject,
  type StyleSubjectTree,
} from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import type { LineLabels, UIState } from "../state/UIStateStore";
import { pictureShown } from "./pictureSequence";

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
      truth[key] = (kind === "variant" ? line?.variant : line?.speaker) === name;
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

const unconditionalStyleImageNames = (
  layouts: UIState["layout"],
  subjects: readonly StyleImageSubject[],
  holders: readonly ImageHolderEntry[],
): Set<string> => {
  const names = new Set<string>();
  const always = subjects.filter(({ conditions }) => conditions.always);
  const roots = new Set(
    (layouts ?? []).flatMap((open) =>
      (open.screen ? [open.name, open.screen] : [open.name]).flatMap((name) => [`layouts:${name}`, `screens:${name}`]),
    ),
  );
  for (const entry of holders) {
    if (
      entry.holds &&
      !entry.branch &&
      roots.has(entry.root) &&
      (entry.inline === "shows" ||
        (entry.inline === undefined && always.some(({ subject }) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE))))
    ) {
      for (let at: ImageHolderEntry | undefined = entry; at; at = at.parent) {
        const tag = at.words[0];
        if (tag) {
          names.add(tag);
        }
      }
    }
  }
  return names;
};

export const savedShowingNames = (
  state: UIState,
  subjects: readonly StyleImageSubject[],
  holders: readonly ImageHolderEntry[],
): Set<string> => {
  const names = new Set<string>();
  for (const open of state.layout ?? []) {
    names.add(open.name);
    if (open.screen) {
      names.add(open.screen);
    }
  }
  for (const [target, written] of Object.entries(state.text ?? {})) {
    if (written?.some((text) => text.text)) {
      names.add(targetElementName(target));
    }
  }
  for (const [target, events] of Object.entries(state.image ?? {})) {
    if (pictureShown(events)) {
      names.add(targetElementName(target));
    }
  }
  for (const name of unconditionalStyleImageNames(state.layout, subjects, holders)) {
    names.add(name);
  }
  return names;
};
