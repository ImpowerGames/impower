import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { readSparkleSelector, type SparkleSelectorReading } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
}

const CONDITION_KINDS = ["showing", "variant", "speaker"] as const;

type ConditionKind = (typeof CONDITION_KINDS)[number];

const isConditionKind = (state: string): state is ConditionKind => (CONDITION_KINDS as readonly string[]).includes(state);

const NAME_TOKEN = /@[\p{L}_-]+|#[^\s>+~.:#]*|::?[\p{L}_-]+/gu;

const ELEMENT_WORD = /[_\p{L}][\p{L}\p{N}_-]*/u;

const COMBINATOR = /[\s>+~]+/;

const withoutGroups = (text: string): string => {
  let out = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += c;
  }
  return out;
};

const compoundSubject = (compound: string | undefined): string | undefined =>
  compound === undefined || compound.startsWith("&") ? undefined : compound.match(ELEMENT_WORD)?.[0];

const armsOf = (reading: SparkleSelectorReading): (string | undefined)[] =>
  reading.items.map((item) =>
    compoundSubject(withoutGroups(item).replace(NAME_TOKEN, "").split(COMBINATOR).filter(Boolean).at(-1)),
  );

const subjectsOf = (reading: SparkleSelectorReading): string[] =>
  armsOf(reading).filter((subject): subject is string => subject !== undefined);

export const readSelectorPath = (keys: readonly string[]): SparkleSelectorReading[] | undefined => {
  const readings: SparkleSelectorReading[] = [];
  for (const key of keys) {
    const reading = readSparkleSelector(key, readings.at(-1)?.afterCombinator ?? false);
    if (reading.refused) return undefined;
    readings.push(reading);
  }
  return readings;
};

export const subjectsAlong = (readings: readonly SparkleSelectorReading[], name: string): string[] => {
  for (let index = readings.length - 1; index >= 0; index -= 1) {
    const arms = armsOf(readings[index]!);
    const subjects = arms.filter((subject): subject is string => subject !== undefined);
    if (subjects.length > 0) {
      return subjects.length < arms.length ? [...new Set([...subjects, ...subjectsAlong(readings.slice(0, index), name)])] : subjects;
    }
  }
  return [name];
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
    const visit = (block: Record<string, unknown>, readings: SparkleSelectorReading[]) => {
      for (const [key, value] of Object.entries(block)) {
        if (key.startsWith("$")) continue;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const reading = readSparkleSelector(key, readings.at(-1)?.afterCombinator ?? false);
          if (!reading.refused) {
            visit(value as Record<string, unknown>, [...readings, reading]);
          }
        } else if (getSparklePropertyName(key) === "image") {
          let at = readings.length - 1;
          while (at >= 0 && subjectsOf(readings[at]!).length === 0) at -= 1;
          const fallback = subjectsAlong(readings.slice(0, Math.max(at, 0)), name);
          const shared = readings.flatMap((reading, index) => (index === at ? [] : reading.gameWideStates));
          const arms = at >= 0 ? armsOf(readings[at]!) : [undefined];
          const armStates = at >= 0 ? readings[at]!.gameWideStates : [];
          arms.forEach((subject, item) => {
            const tested = [...shared, ...armStates.filter((state) => state.item === item)];
            for (const target of subject ? [subject] : fallback) {
              const entry = subjectEntry(target);
              for (const { state, name: condition } of tested) {
                if (isConditionKind(state)) entry[state].add(condition);
              }
            }
          });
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
