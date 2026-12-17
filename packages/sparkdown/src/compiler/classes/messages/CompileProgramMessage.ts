import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseMessage } from "@impower/jsonrpc/src/common/types/ResponseMessage";
import type { SparkProgram } from "../../types/SparkProgram";
import type { VersionedTextDocumentIdentifier } from "../../types/VersionedTextDocumentIdentifier";

export type CompileProgramMethod = typeof CompileProgramMessage.method;

export interface CompileProgramParams {
  textDocument: { uri: string };
  workspace?: string;
  startFrom?: { file: string; line: number };
}

export interface CompileProgramResult {
  textDocument: VersionedTextDocumentIdentifier;
  program: SparkProgram;
  checkpoint?: string;
  builtinGlobalNames?: string[];
  builtinTypeNames?: string[];
}

export class CompileProgramMessage {
  static readonly method = "compiler/compile";
  static readonly type = new MessageProtocolRequestType<
    CompileProgramMethod,
    CompileProgramParams,
    CompileProgramResult
  >(CompileProgramMessage.method);
}

export namespace CompileProgramMessage {
  export interface Request extends RequestMessage<
    CompileProgramMethod,
    CompileProgramParams,
    CompileProgramResult
  > {}
  export type Response = ResponseMessage<
    CompileProgramMethod,
    CompileProgramResult
  >;
}
