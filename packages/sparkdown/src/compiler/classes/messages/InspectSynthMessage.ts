import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { SynthDeclaration } from "../../utils/synthDeclarationAt";

export interface InspectSynthParams {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export type InspectSynthResult = (SynthDeclaration & {
  synth?: Record<string, unknown>;
  diagnostic?: string;
  hint?: string;
  projectRevision?: number;
  scripts?: Record<string, number>;
}) | null;

export type SynthLookupResult = InspectSynthResult | "needs-compilation" | undefined;

export const InspectSynthMessage = new MessageProtocolRequestType<
  "compiler/inspectSynth",
  InspectSynthParams,
  { target: InspectSynthResult; needsCompilation?: true }
>("compiler/inspectSynth");
