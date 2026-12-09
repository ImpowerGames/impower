import type {
  DefinitionLookupResult,
  DefinitionPoint,
  DefinitionTarget,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SynthDeclaration } from "./synthDeclarationAt";

export type SynthTarget = SynthDeclaration & DefinitionTarget & { synth?: Record<string, unknown> };

export type InspectSynthParams = DefinitionPoint;

export type InspectSynthResult = SynthTarget | null;

export type InspectSynthResponse = InspectDefinitionResponse<SynthTarget>;

export type SynthLookupResult = DefinitionLookupResult<SynthTarget>;
