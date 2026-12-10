import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { DefinitionEditResult, FieldOperation } from "../../utils/definitionFieldSources";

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
