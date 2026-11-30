import { SynthBuffer } from "../classes/helpers/SynthBuffer";
import type { Synth } from "../types/Synth";

export function renderSynthOneShot(synth: Synth, sampleRate: number) {
  return new SynthBuffer(synth, [{}], sampleRate);
}
