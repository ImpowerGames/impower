import {
  shorthandParts,
  shownText,
  storyTextValueOf,
  withoutDirectives,
  writtenParts,
  type StoryCue,
  type StoryPart,
} from "../../display/storyParts";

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
