import type {
  DefinitionLookupResult,
  DefinitionPoint,
  DefinitionTarget,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SynthDeclaration } from "./synthDeclarationAt";

export interface SynthCadence {
  letter_pause: number;
  min_syllable_length: number;
}

export type SynthTarget = SynthDeclaration & DefinitionTarget & {
  synth?: Record<string, unknown>;
  defaults?: Record<string, unknown>;
  cadence?: SynthCadence;
};

export type InspectSynthParams = DefinitionPoint;

export type InspectSynthResult = SynthTarget | null;

export type InspectSynthResponse = InspectDefinitionResponse<SynthTarget>;

export type SynthLookupResult = DefinitionLookupResult<SynthTarget>;
