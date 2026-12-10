export interface SyllableTiming {
  letter_pause?: number;
  min_syllable_length?: number;
}

export const getSyllableLength = (envelopeDuration: number, typewriter?: SyllableTiming): number =>
  Math.max(typewriter?.min_syllable_length || 0, Math.round(envelopeDuration / (typewriter?.letter_pause ?? 0)));
