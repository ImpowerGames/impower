const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

export const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export const isBlackKey = (midi: number) => BLACK_KEYS.has(((midi % 12) + 12) % 12);

export const midiOf = (frequency: number) => 69 + 12 * Math.log2(frequency / 440);

export const frequencyOf = (midi: number) => +(440 * 2 ** ((midi - 69) / 12)).toFixed(2);

export const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

export const MIN_OCTAVE = 0;
export const MAX_OCTAVE = 7;

export const octaveFor = (frequency: number | undefined) => {
  if (typeof frequency !== "number" || !(frequency > 0)) return 4;
  const midi = Math.round(midiOf(frequency));
  return Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, Math.floor(midi / 12) - 1));
};

export const exactNote = (frequency: number | undefined) => {
  if (typeof frequency !== "number" || !(frequency > 0)) return undefined;
  const midi = Math.round(midiOf(frequency));
  return frequencyOf(midi) === frequency ? midi : undefined;
};
