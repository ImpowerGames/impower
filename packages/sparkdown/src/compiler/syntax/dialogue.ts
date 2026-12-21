import { classBody, type CodeRange, ONIGURUMA_SPACE_RANGES, parseRanges } from "@impower/textmate-grammar-tree/src/grammar/utils/onigurumaRanges";
import { shorthandParts, shownText, storyTextValueOf, withoutDirectives, writtenParts, type StoryCue, type StoryPart } from "../../display/storyParts";

const LINE_BREAKS = [0x0a, 0x0d];

const withoutLineBreaks = (ranges: CodeRange[]): CodeRange[] =>
  ranges.flatMap(([from, to]) => {
    const kept: CodeRange[] = [];
    let start = from;
    for (const code of LINE_BREAKS) {
      if (code < start || code > to) continue;
      if (code > start) kept.push([start, code - 1]);
      start = code + 1;
    }
    if (start <= to) kept.push([start, to]);
    return kept;
  });

const WS = `[${classBody(withoutLineBreaks(parseRanges(ONIGURUMA_SPACE_RANGES)))}]`;

const CUE_TAIL = `(${WS}*)(${WS}[(][^()\\r\\n]*?[)])?($|${WS}*)(${WS}\\[(?:[^\\[\\r\\n][^\\r\\n]*?)?\\])?`;

const ONLY_CUE_TAIL = new RegExp(`^${CUE_TAIL}${WS}*$`, "u");

const SPEAKER_BEING_WRITTEN = new RegExp(
  `^([^\\r\\n]*[^\\s])${WS}+as${WS}+((?:[a-zA-Z_][a-zA-Z0-9_]*(?:@[a-zA-Z0-9_]*)*)?)$`,
  "u",
);

const SPEAKER_REST = /^[a-zA-Z0-9_@]*/;

const VARIANT_SHORTHANDS: ReadonlyMap<string, string> = new Map([["<", "left"], [">", "right"]]);

const VARIANT_WORD = /^[\p{L}\p{N}_]+$/u;

export function cueVariant(written: string): string | undefined {
  const word = written.trim();
  return VARIANT_SHORTHANDS.get(word) ?? (VARIANT_WORD.test(word) ? word : undefined);
}

export function readSpeakerBeingWritten(
  before: string,
  after: string,
): { name: string; typed: string; rest: string; tail: string; endsCue: boolean } | undefined {
  const match = SPEAKER_BEING_WRITTEN.exec(before);
  if (!match) return undefined;
  const rest = SPEAKER_REST.exec(after)![0];
  const tail = after.slice(rest.length);
  return { name: match[1]!, typed: match[2]!, rest, tail, endsCue: ONLY_CUE_TAIL.test(tail) };
}

export type CharacterNames = Record<string, string>;

export const nameText = (name: unknown): string | undefined => {
  if (typeof name === "string") return name;
  const parts = storyTextValueOf(name);
  return parts ? shownText(parts) : undefined;
};

export const characterNames = (
  context: Record<string, any> | undefined,
): CharacterNames => {
  const names: CharacterNames = Object.create(null);
  const characters = Object.entries<any>(context?.["character"] ?? {});
  for (const [key, character] of characters) {
    const aliases = character?.aliases;
    if (!key.startsWith("$") && Array.isArray(aliases)) {
      for (const alias of aliases) {
        if (typeof alias === "string" && alias) {
          const owner = Object.hasOwn(names, alias) ? names[alias] : key;
          names[alias] = owner === key ? key : "";
        }
      }
    }
  }
  for (const [key, character] of characters) {
    const name = nameText(character?.name);
    if (name) {
      names[name] = key;
    }
  }
  return names;
};

export const cueCharacter = (
  context: Record<string, any> | undefined,
  names: CharacterNames,
  cue: StoryCue,
): string | undefined => {
  const characters = context?.["character"];
  const own = (key: string) =>
    characters && Object.hasOwn(characters, key) && characters[key]
      ? key
      : undefined;
  if (cue.speaker) {
    return own(cue.speaker);
  }
  const spellings = cueNameSpellings(cue.name);
  const firstOf = (find: (spelling: string) => string | undefined) => {
    for (const spelling of spellings) {
      const found = find(spelling);
      if (found) return found;
    }
    return undefined;
  };
  const named = (spelling: string) => {
    const key = names[spelling] || "";
    return nameText(characters?.[key]?.name) === spelling ? own(key) : undefined;
  };
  return firstOf(own) ?? firstOf(named) ?? firstOf((spelling) => own(names[spelling] || ""));
};

export const cueNameSpellings = (name: readonly StoryPart[]): string[] => {
  const shown = withoutDirectives(name);
  return [...new Set([writtenParts(shown).trim(), shorthandParts(shown).trim()])];
};

export const CHARACTER_ALIAS_ID = "character.?.aliases=";

export const getCharacterIdentifier = (characterName: string): string => {
  return characterName
    .replace(/([ ])/g, "_")
    .replace(/([^\p{L}\p{N}_])/gu, "")
    .toLowerCase();
};

export const isMonologue = (seconds: number): boolean => {
  return seconds > 30;
};

const SANITIZER_REGEX = /[^\w]/gi;
const PUNCTUATION_REGEX = /(\.|\?|!|:) |(, )/g;

export const calculateSpeechDuration = (dialogue: string): number => {
  let duration = 0;

  const sanitized = dialogue.replace(SANITIZER_REGEX, "");
  duration += (sanitized.length / 3) * 0.1945548;

  const punctuationMatches = dialogue.match(PUNCTUATION_REGEX);
  if (punctuationMatches) {
    if (punctuationMatches[0]) {
      duration += 0.75 * punctuationMatches[0].length;
    }
    if (punctuationMatches[1]) {
      duration += 0.3 * punctuationMatches[1].length;
    }
  }
  return duration;
};

export const getRuntimeString = (seconds: number): string => {
  const time = new Date();
  time.setHours(0);
  time.setMinutes(0);
  time.setSeconds(seconds);
  if (seconds >= 3600) {
    return (
      time.getHours().toString().padStart(2, "0") +
      ":" +
      time.getMinutes().toString().padStart(2, "0") +
      ":" +
      time.getSeconds().toString().padStart(2, "0")
    );
  } else {
    return (
      (time.getHours() * 60 + time.getMinutes()).toString().padStart(2, "0") +
      ":" +
      time.getSeconds().toString().padStart(2, "0")
    );
  }
};
