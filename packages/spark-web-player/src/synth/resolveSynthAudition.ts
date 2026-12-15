import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import type { SynthTarget } from "@impower/sparkdown/src/compiler/utils/synthInspection";
import type { RenderSynthResult } from "../main/workers/messages/RenderSynthMessage";
import {
  resolveDefinitionAt,
  type DefinitionPreparation,
  type DefinitionSettleEdit,
  type DefinitionSettlement,
  type DefinitionSettleSource,
} from "../inspector/resolveDefinitionAt";

type RenderSynth = (synth: Synth, sampleRate: number) => Promise<RenderSynthResult | undefined>;

export interface SynthAuditionSource extends Omit<DefinitionSettleSource<SynthTarget, RenderSynthResult>, keyof DefinitionPreparation<SynthTarget, RenderSynthResult>> {
  render: RenderSynth;
}

export interface SynthAuditionEdit extends DefinitionSettleEdit {
  sampleRate: number;
}

export type SynthAuditionResolution =
  | { outcome: "ready"; synth: Record<string, unknown>; audio: RenderSynthResult; scripts: Record<string, number> }
  | { outcome: "superseded" | "rejected" };

export const synthPreparation = (sampleRate: number, render: RenderSynth): DefinitionPreparation<SynthTarget, RenderSynthResult> => ({
  ready: (target) => Boolean(target.synth),
  prepare: (target) => render(target.synth as unknown as Synth, sampleRate),
});

export const synthAuditionOf = (settled: DefinitionSettlement<SynthTarget, RenderSynthResult>): SynthAuditionResolution =>
  settled.outcome === "ready"
    ? { outcome: "ready", synth: settled.target.synth!, audio: settled.prepared, scripts: settled.scripts }
    : settled;

export async function resolveSynthAudition(
  source: SynthAuditionSource,
  edit: SynthAuditionEdit,
): Promise<SynthAuditionResolution> {
  return synthAuditionOf(await resolveDefinitionAt({ ...source, ...synthPreparation(edit.sampleRate, source.render) }, edit));
}
