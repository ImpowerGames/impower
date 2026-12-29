import type { Chunk } from "../types/Chunk";
import type { Inflection } from "../types/Inflection";
import type { Phrase } from "../types/Phrase";
import type { Prosody } from "../types/Prosody";
import type { Typewriter } from "../types/Typewriter";
import { getStressMatch } from "./getStressMatch";

type StressMark = "bolded" | "italicized" | "underlined" | "struck" | "yelled";

const PITCH_SCALES: readonly [StressMark, keyof Typewriter][] = [
  ["bolded", "bold_pitch_scale"],
  ["italicized", "italic_pitch_scale"],
  ["underlined", "underline_pitch_scale"],
  ["struck", "strikethrough_pitch_scale"],
  ["yelled", "yelled_pitch_scale"],
];

const CONTOUR_SCALE = 0.5;

const getFormattingStress = (
  chunks: Chunk[],
  index: number,
  formatting: StressMark,
): number => {
  const chunk = chunks[index]!;
  const prevChunk = chunks[index - 1];
  const nextChunk = chunks[index + 1];
  const level = chunk[formatting];
  if (level) {
    return level;
  }
  if (chunk.text === " ") {
    const prevLevel = prevChunk?.[formatting];
    if (prevLevel) {
      return prevLevel;
    }
    const nextLevel = nextChunk?.[formatting];
    if (nextLevel) {
      return nextLevel;
    }
  }
  return 0;
};

const getPitchStress = (
  chunks: Chunk[],
  index: number,
  typewriter: Typewriter | undefined,
): number => {
  let stress = 0;
  for (const [mark, scale] of PITCH_SCALES) {
    const level = getFormattingStress(chunks, index, mark);
    if (level) {
      stress += level * (Number(typewriter?.[scale]) || 0);
    }
  }
  return stress;
};

export const stressPhrases = (
  phrases: Phrase[],
  characterProsody: Prosody | undefined,
  characterInflection: Inflection | undefined,
  typewriterFor: (target: string) => Typewriter | undefined,
): void => {
  const lineIncrement = 1;
  let lineLevel = (phrases.length - 1) * lineIncrement;
  phrases.forEach((phrase) => {
    if (phrase.text?.trim()) {
      const chunks = phrase.chunks;
      if (chunks) {
        const typewriter = typewriterFor(phrase.target || "");
        const [finalStressType, punctuation] = getStressMatch(
          phrase.text,
          characterProsody,
        );
        const inflectionByStress =
          characterInflection?.[finalStressType || "statement"];
        const inflection =
          inflectionByStress &&
          typeof inflectionByStress === "object" &&
          Array.isArray(inflectionByStress)
            ? (inflectionByStress as number[])
            : [0];
        const startLevel = inflection[0]!;
        const endLevel = inflection[inflection.length - 1]!;
        const inflectionSlope = endLevel - startLevel;
        const inflectionDirection = inflectionSlope > 0 ? 1 : -1;
        const phraseLevel = (punctuation.length - 1) * inflectionDirection;

        let inflectionIndex = inflection.length - 1;
        for (let i = chunks.length - 1; i >= 0; i -= 1) {
          const chunk = chunks[i]!;
          if (chunk.pitch == null) {
            const inflectionLevel = inflection[inflectionIndex]!;
            const contour = lineLevel + phraseLevel + inflectionLevel;
            chunk.pitch =
              (contour * CONTOUR_SCALE + getPitchStress(chunks, i, typewriter)) *
              (chunk.pitchMultiplier ?? 1);
            if (chunk.voicedSyllable) {
              inflectionIndex = Math.max(0, inflectionIndex - 1);
            }
          }
        }

        if (phrase.text.endsWith("\n")) {
          lineLevel =
            inflectionSlope > 0
              ? lineLevel + lineIncrement
              : lineLevel - lineIncrement;
        }
      }
    }
  });
};
