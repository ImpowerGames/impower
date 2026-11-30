import { SynthBuffer } from "../classes/helpers/SynthBuffer";
import type { Synth } from "../types/Synth";
import { getDuration } from "./synthesizeSound";

const MAX_DURATION_SECONDS = 30;

export function renderSynthOneShot(synth: Synth, sampleRate: number) {
  const duration = Math.min(getDuration(synth, sampleRate), MAX_DURATION_SECONDS);
  return new SynthBuffer(
    synth,
    [{ duration: Math.max(0, duration || 0), extendSustain: false }],
    sampleRate,
  );
}
