import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type {
  DefinitionEditResult,
  DefinitionPoint,
  FieldOperation,
  InspectDefinitionResponse,
} from "../types/inspectionTypes";

export interface InspectDefinitionParams extends DefinitionPoint {
  type: string;
}

export const InspectDefinitionMessage = new MessageProtocolRequestType<
  "compiler/inspectDefinition",
  InspectDefinitionParams,
  InspectDefinitionResponse
>("compiler/inspectDefinition");

export interface DefinitionEdit {
  uri: string;
  version: number;
  line: number;
  name: string;
  operations: FieldOperation[];
}

export interface EditDefinitionParams extends DefinitionEdit {
  type: string;
}

export const EditDefinitionMessage = new MessageProtocolRequestType<
  "compiler/editDefinition",
  EditDefinitionParams,
  DefinitionEditResult
>("compiler/editDefinition");
