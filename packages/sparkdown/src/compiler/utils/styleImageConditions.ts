import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { readSparkleSelector, type SparkleSelectorReading } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
  always?: true;
}

const CONDITION_KINDS = ["showing", "variant", "speaker"] as const;

type ConditionKind = (typeof CONDITION_KINDS)[number];

const isConditionKind = (state: string): state is ConditionKind => (CONDITION_KINDS as readonly string[]).includes(state);

const NAME_TOKEN = /@[\p{L}_-]+|#[^\s>+~.:#]*|::?[\p{L}_-]+/gu;

const ELEMENT_WORDS = /[_\p{L}][\p{L}\p{N}_-]*/gu;

const SEPARATOR = /^(?:\s*[>+~]\s*|\s+)$/;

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

type Arm = { key: string } | { self: string[] } | { star: { anchor?: string; direct: boolean } };

const wordsOf = (compound: string): string[] => compound.match(ELEMENT_WORDS) ?? [];

const armOf = (item: string): Arm => {
  const pieces = withoutGroups(item)
    .replace(NAME_TOKEN, "")
    .trim()
    .split(/(\s*[>+~]\s*|\s+)/)
    .filter((piece) => piece !== "");
  let previous: string | undefined;
  let last: string | undefined;
  let between = "";
  let pending = "";
  for (const piece of pieces) {
    if (SEPARATOR.test(piece)) {
      pending += piece;
      continue;
    }
    previous = last;
    between = pending;
    pending = "";
    last = piece;
  }
  if (last === undefined) return { self: [] };
  const words = wordsOf(last);
  if (last.startsWith("&")) return { self: words };
  if (words.length > 0) return { key: words.join(".") };
  if (!last.includes("*")) return { self: [] };
  const anchor = previous && !previous.startsWith("&") ? wordsOf(previous).join(".") : "";
  return { star: { ...(anchor ? { anchor } : {}), direct: between.includes(">") } };
};

const armsOf = (reading: SparkleSelectorReading): Arm[] => reading.items.map(armOf);

const informative = (arm: Arm): boolean => !("self" in arm) || arm.self.length > 0;

export const isUniversalSubject = (subject: string): boolean => subject.endsWith("*");

const resolveArm = (arm: Arm, outer: () => string[]): string[] => {
  if ("key" in arm) return [arm.key];
  if ("self" in arm) {
    return outer().map((subject) =>
      arm.self.length > 0 && !isUniversalSubject(subject) ? [subject, ...arm.self].join(".") : subject,
    );
  }
  const join = arm.star.direct ? " > *" : " *";
  if (arm.star.anchor) return [`${arm.star.anchor}${join}`];
  return outer().map((subject) => (isUniversalSubject(subject) ? subject : `${subject}${join}`));
};

export const readSelectorPath = (keys: readonly string[]): SparkleSelectorReading[] | undefined => {
  const readings: SparkleSelectorReading[] = [];
  for (const key of keys) {
    const reading = readSparkleSelector(key, readings.at(-1)?.afterCombinator ?? false);
    if (reading.refused) return undefined;
    readings.push(reading);
  }
  return readings;
};

const lastInformative = (readings: readonly SparkleSelectorReading[]): number => {
  let at = readings.length - 1;
  while (at >= 0 && !armsOf(readings[at]!).some(informative)) at -= 1;
  return at;
};

export const subjectsAlong = (readings: readonly SparkleSelectorReading[], name: string): string[] => {
  const at = lastInformative(readings);
  if (at < 0) return [name];
  const outer = () => subjectsAlong(readings.slice(0, at), name);
  return [...new Set(armsOf(readings[at]!).flatMap((arm) => resolveArm(arm, outer)))];
};

const conditional = (reading: SparkleSelectorReading): boolean =>
  reading.gameWideStates.length > 0 ||
  reading.atRules.length > 0 ||
  reading.items.some((item) => withoutGroups(item).includes(":"));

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
  const found = new Map<string, Record<ConditionKind, Set<string>> & { always: boolean }>();
  const subjectEntry = (subject: string) => {
    let entry = found.get(subject);
    if (!entry) {
      entry = { showing: new Set(), variant: new Set(), speaker: new Set(), always: false };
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
          const at = lastInformative(readings);
          const outer = () => subjectsAlong(readings.slice(0, Math.max(at, 0)), name);
          const shared = readings.flatMap((reading, index) => (index === at ? [] : reading.gameWideStates));
          const arms: Arm[] = at >= 0 ? armsOf(readings[at]!) : [{ self: [] }];
          const armStates = at >= 0 ? readings[at]!.gameWideStates : [];
          const always = String(value).trim() !== "none" && !readings.some(conditional);
          arms.forEach((arm, item) => {
            const tested = [...shared, ...armStates.filter((state) => state.item === item)];
            for (const target of resolveArm(arm, outer)) {
              const entry = subjectEntry(target);
              entry.always ||= always;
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
    if (entry.always) conditions.always = true;
    listed[subject] = conditions;
  }
  return listed;
};
