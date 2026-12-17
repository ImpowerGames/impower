import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import { getPictureName } from "../../../../sparkle-style-transformer/src/utils/transformers";
import {
  PRESENCE_STATES,
  readSparkleSelector,
  type Presence,
  type SparkleSelectorReading,
} from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { formatStyleSubject, type StyleSubject, type StyleSubjectCombinator } from "./styleSubject";

export interface StyleImageConditions {
  showing?: string[];
  variant?: string[];
  speaker?: string[];
  presence?: Presence[];
  always?: true;
}

const CONDITION_KINDS = ["showing", "variant", "speaker"] as const;

type ConditionKind = (typeof CONDITION_KINDS)[number];

const isConditionKind = (state: string): state is ConditionKind => (CONDITION_KINDS as readonly string[]).includes(state);

const NAME_TOKEN = /@[\p{L}_-]+|#[^\s>+~.:#]*|::?[\p{L}_-]+/gu;

const ELEMENT_WORDS = /[_\p{L}][\p{L}\p{N}_-]*/gu;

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

const wordsOf = (compound: string): string[] => compound.match(ELEMENT_WORDS) ?? [];

const resolveItem = (item: string, outer: StyleSubject): StyleSubject => {
  const pieces = withoutGroups(item)
    .replace(NAME_TOKEN, "")
    .trim()
    .split(/\s*([>+~])\s*|(\s)\s*/)
    .reduce<string[]>((parts, piece, index) => {
      const slot = index % 3;
      if (slot === 0) parts.push(piece ?? "");
      else if (piece !== undefined) parts.push(piece);
      return parts;
    }, []);
  const first = pieces[0] ?? "";
  if (pieces.slice(2).some((piece, index) => index % 2 === 0 && piece.includes("&"))) {
    return outer;
  }
  const self = first === "" || first.includes("&");
  const compounds = outer.compounds.map((compound) => [...compound]);
  const combinators = [...outer.combinators];
  if (self) {
    const last = compounds[compounds.length - 1]!;
    for (const word of wordsOf(first)) {
      if (!last.includes(word)) last.push(word);
    }
  } else {
    combinators.push(" ");
    compounds.push(first.includes("*") ? [] : wordsOf(first));
  }
  for (let i = 1; i + 1 < pieces.length; i += 2) {
    combinators.push(pieces[i] as StyleSubjectCombinator);
    const piece = pieces[i + 1]!;
    compounds.push(piece.includes("*") ? [] : wordsOf(piece));
  }
  return { compounds, combinators };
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

interface SubjectPath {
  subject: StyleSubject;
  tested: { state: string; name: string }[];
  presence: Presence[];
  conditional: boolean;
}

const itemConditional = (item: string): boolean => /[:[]/.test(item);


const followPaths = (readings: readonly SparkleSelectorReading[], name: string): SubjectPath[] => {
  let paths: SubjectPath[] = [
    { subject: { compounds: [[name]], combinators: [] }, tested: [], presence: [], conditional: false },
  ];
  for (const reading of readings) {
    paths = paths.flatMap((path) =>
      reading.items.map((item, index) => {
        const states = reading.gameWideStates.filter((state) => state.item === index);
        return {
          subject: resolveItem(item, path.subject),
          tested: [...path.tested, ...states],
          presence: [
            ...path.presence,
            ...reading.presenceStates.filter((state) => state.item === index).map((state) => state.presence),
          ],
          conditional: path.conditional || reading.atRules.length > 0 || states.length > 0 || itemConditional(item),
        };
      }),
    );
  }
  return paths;
};

export const subjectsAlong = (readings: readonly SparkleSelectorReading[], name: string): string[] => [
  ...new Set(followPaths(readings, name).map((path) => formatStyleSubject(path.subject))),
];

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

const walkStyleImage = (name: string, style: unknown, onImage: (path: SubjectPath, value: unknown) => void): void => {
  if (name.startsWith("$") || !style || typeof style !== "object") return;
  const visit = (block: Record<string, unknown>, readings: SparkleSelectorReading[]) => {
    for (const [key, value] of Object.entries(block)) {
      if (key.startsWith("$")) continue;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const reading = readSparkleSelector(key, readings.at(-1)?.afterCombinator ?? false);
        if (!reading.refused) {
          visit(value as Record<string, unknown>, [...readings, reading]);
        }
      } else if (getSparklePropertyName(key) === "image") {
        for (const path of followPaths(readings, name)) {
          onImage(path, value);
        }
      }
    }
  };
  visit(style as Record<string, unknown>, []);
};

const walkStyleImages = (
  styles: Record<string, unknown> | undefined,
  onImage: (path: SubjectPath, value: unknown) => void,
): void => {
  for (const [name, style] of Object.entries(styles ?? {})) {
    walkStyleImage(name, style, onImage);
  }
};

export const collectStylePictures = (styles: Record<string, unknown> | undefined): Record<string, string[]> => {
  const found = new Map<string, Set<string>>();
  walkStyleImages(styles, (path, value) => {
    const picture = getPictureName(value);
    if (!picture || picture === "none") return;
    const subject = formatStyleSubject(path.subject);
    const pictures = found.get(subject) ?? new Set<string>();
    pictures.add(picture);
    found.set(subject, pictures);
  });
  const listed: Record<string, string[]> = {};
  for (const [subject, pictures] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
    listed[subject] = [...pictures].sort();
  }
  return listed;
};

export interface StyleImageSighting {
  subject: string;
  always: boolean;
  tested: readonly { state: string; name: string }[];
  presence: readonly Presence[];
}

export const styleImageSightings = (name: string, style: unknown): StyleImageSighting[] => {
  const sightings: StyleImageSighting[] = [];
  walkStyleImage(name, style, (path, value) => {
    sightings.push({
      subject: formatStyleSubject(path.subject),
      always: String(value).trim() !== "none" && !path.conditional,
      tested: path.tested,
      presence: path.presence,
    });
  });
  return sightings;
};

export const mergeStyleImages = (styles: Iterable<readonly StyleImageSighting[]>): Record<string, StyleImageConditions> => {
  const found = new Map<string, Record<ConditionKind, Set<string>> & { presence: Set<Presence>; always: boolean }>();
  const subjectEntry = (subject: string) => {
    let entry = found.get(subject);
    if (!entry) {
      entry = { showing: new Set(), variant: new Set(), speaker: new Set(), presence: new Set(), always: false };
      found.set(subject, entry);
    }
    return entry;
  };
  for (const sightings of styles) {
    for (const sighting of sightings) {
      const entry = subjectEntry(sighting.subject);
      entry.always ||= sighting.always;
      for (const { state, name: condition } of sighting.tested) {
        if (isConditionKind(state)) entry[state].add(condition);
      }
      for (const presence of sighting.presence) entry.presence.add(presence);
    }
  }
  const listed: Record<string, StyleImageConditions> = {};
  for (const [subject, entry] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
    const conditions: StyleImageConditions = {};
    for (const kind of CONDITION_KINDS) {
      if (entry[kind].size) conditions[kind] = [...entry[kind]].sort();
    }
    if (entry.presence.size) conditions.presence = PRESENCE_STATES.filter((presence) => entry.presence.has(presence));
    if (entry.always) conditions.always = true;
    listed[subject] = conditions;
  }
  return listed;
};
