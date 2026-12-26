import { type Create } from "../../../core/types/Create";
import { type RecursivePartial } from "../../../core/types/RecursivePartial";
import { type Synth } from "../types/Synth";

export const optional_synth: Create<RecursivePartial<Synth> & { $type: "synth"; $name: "$optional" }> = () => ({
  $type: "synth",
  $name: "$optional",
  envelope: { points: [{ time: 0, level: 0 }] },
  arpeggio: { steps: [{ tone: 0, level: 1, phase: 0, shape: "sine" }] },
  tremolo: { order: 0 },
  ring: { order: 0 },
  wahwah: { order: 0 },
  bitcrush: { order: 0 },
  delay: { order: 0 },
});
