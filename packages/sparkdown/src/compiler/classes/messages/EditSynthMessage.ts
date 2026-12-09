import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { SynthEditResult, SynthOperation } from "../../utils/synthFieldSources";

export interface EditSynthParams {
  uri: string;
  version: number;
  line: number;
  name: string;
  operations: SynthOperation[];
}

export const EditSynthMessage = new MessageProtocolRequestType<
  "compiler/editSynth",
  EditSynthParams,
  SynthEditResult
>("compiler/editSynth");
