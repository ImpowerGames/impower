import type { ArpeggioStep } from "../types/Synth";

export const toneSteps = (...tones: number[]): ArpeggioStep[] =>
  tones.map((tone) => ({ tone }));

export const levelSteps = (...levels: number[]): ArpeggioStep[] =>
  levels.map((level) => ({ level }));

const MAJOR_TONES_UP = [
  [0, 3, 9],
  [0, 4, 8],
  [0, 6, 10],
  [1, 4, 10],
  [1, 6, 9],
  [1, 7, 11],
  [2, 6, 11],
  [2, 7, 10],
  [2, 8, 12],
  [3, 7, 12],
  [3, 8, 11],
  [4, 9, 12],
];

export const MAJOR_ARPEGGIOS_UP = MAJOR_TONES_UP.map((tones) =>
  toneSteps(...tones),
);

export const MAJOR_ARPEGGIOS_DOWN = MAJOR_TONES_UP.map((tones) =>
  toneSteps(...[...tones].reverse()),
);
