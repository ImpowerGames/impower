import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { SynthDeclaration } from "../../utils/synthDeclarationAt";
import type { SynthFieldSources } from "../../utils/synthFieldSources";

export interface InspectSynthParams {
  uri: string;
  line: number;
  sourceVersion?: number;
}

export type InspectSynthResult = (SynthDeclaration & {
  synth?: Record<string, unknown>;
  inherited?: Record<string, unknown>;
  fields?: SynthFieldSources;
  diagnostic?: string;
  hint?: string;
  unresolved?: true;
  projectRevision?: number;
  scripts?: Record<string, number>;
}) | null;

type SynthCompilation = { target: InspectSynthResult; compileUri: string };

export type SynthLookupResult = InspectSynthResult | SynthCompilation | undefined;

export interface InspectSynthResponse {
  target: InspectSynthResult;
  compileUri?: string;
  rejected?: true;
}

export function synthLookupResult({ target, compileUri, rejected }: InspectSynthResponse): SynthLookupResult {
  if (rejected) return undefined;
  return compileUri ? { target, compileUri } : target;
}

export const InspectSynthMessage = new MessageProtocolRequestType<
  "compiler/inspectSynth",
  InspectSynthParams,
  InspectSynthResponse
>("compiler/inspectSynth");
