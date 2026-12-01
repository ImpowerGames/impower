import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { sparkleSelectorGameWideStates } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
}

const CONDITION_KINDS = ["showing", "variant", "speaker"] as const;

type ConditionKind = (typeof CONDITION_KINDS)[number];

const isConditionKind = (state: string): state is ConditionKind => (CONDITION_KINDS as readonly string[]).includes(state);

const NOT_ELEMENT = /@[\p{L}_-]+(?:\([^()]*\))?|#[^\s>+~,]*|\[[^\]]*\]|::?[\p{L}_-]+(?:\([^()]*\))?/gu;

const ELEMENT_WORD = /[_\p{L}][\p{L}\p{N}_-]*/gu;

export const selectorSubjects = (key: string): string[] =>
  key
    .replace(NOT_ELEMENT, " ")
    .split(",")
    .flatMap((part) => [...part.matchAll(ELEMENT_WORD)].map((m) => m[0]).slice(-1));

export const pathSubjects = (path: readonly string[]): string[] => {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const subjects = selectorSubjects(path[index]!);
    if (subjects.length > 0) return subjects;
  }
  return [];
};

export const collectInlineImages = (trees: readonly unknown[]): Set<string> => {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    const props = node["props"];
    if (node["kind"] === "element" && typeof node["tag"] === "string" && props && typeof props === "object" && "image" in props) {
      names.add(node["tag"]);
    }
    for (const v of Object.values(node)) {
      if (v !== null && typeof v === "object") visit(v);
    }
  };
  visit(trees);
  return names;
};

export const collectStyleImages = (styles: Record<string, unknown> | undefined): Record<string, StyleImageConditions> => {
  const found = new Map<string, Record<ConditionKind, Set<string>>>();
  const subjectEntry = (subject: string) => {
    let entry = found.get(subject);
    if (!entry) {
      entry = { showing: new Set(), variant: new Set(), speaker: new Set() };
      found.set(subject, entry);
    }
    return entry;
  };
  for (const [name, style] of Object.entries(styles ?? {})) {
    if (name.startsWith("$") || !style || typeof style !== "object") continue;
    const visit = (block: Record<string, unknown>, path: string[]) => {
      for (const [key, value] of Object.entries(block)) {
        if (key.startsWith("$")) continue;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          visit(value as Record<string, unknown>, [...path, key]);
        } else if (getSparklePropertyName(key) === "image") {
          const subjects = pathSubjects(path);
          const tested = path.flatMap((step) => sparkleSelectorGameWideStates(step));
          for (const subject of subjects.length > 0 ? subjects : [name]) {
            const entry = subjectEntry(subject);
            for (const { state, name: condition } of tested) {
              if (isConditionKind(state)) entry[state].add(condition);
            }
          }
        }
      }
    };
    visit(style as Record<string, unknown>, []);
  }
  const listed: Record<string, StyleImageConditions> = {};
  for (const [subject, entry] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
    const conditions: StyleImageConditions = {};
    for (const kind of CONDITION_KINDS) {
      if (entry[kind].size) conditions[kind] = [...entry[kind]].sort();
    }
    listed[subject] = conditions;
  }
  return listed;
};
