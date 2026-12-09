import type { Synth } from "../types/Synth";

export const getSynthEnvelopeDuration = (envelope?: Partial<Synth["envelope"]>): number =>
  (envelope?.offset ?? 0) + (envelope?.attack ?? 0) + (envelope?.decay ?? 0) +
  (envelope?.sustain ?? 0) + (envelope?.release ?? 0);
