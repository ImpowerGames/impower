import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseMessage } from "@impower/jsonrpc/src/common/types/ResponseMessage";
import type { SparkProgram } from "../types/programTypes";
import type { VersionedTextDocumentIdentifier } from "../types/documentTypes";
import type { ProgramAddress, AddressQuery, LineBeat, SourceLocation } from "../types/programAddress";
import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { SimulationError, SimulationFailure } from "../../route";
import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";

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
  typeCheck?: number;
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

export type CompiledProgramMethod = typeof CompiledProgramMessage.method;

export interface CompiledProgramParams {
  textDocument: VersionedTextDocumentIdentifier;
  program: SparkProgram;
  types?: "checked" | "unchecked";
  sources?: Record<string, number>;
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
  simulatedAddress?: ProgramAddress | null;
  simulatedProgramId?: string;
  simulationErrors?: SimulationError[];
}

export class CompiledProgramMessage {
  static readonly method = "compiler/didCompile";
  static readonly type = new MessageProtocolNotificationType<
    CompiledProgramMethod,
    CompiledProgramParams
  >(CompiledProgramMessage.method);
}

export namespace CompiledProgramMessage {
  export interface Notification extends NotificationMessage<
    CompiledProgramMethod,
    CompiledProgramParams
  > {}
}

export type PreviewCompileProgramMethod =
  typeof PreviewCompileProgramMessage.method;

export interface PreviewCompileProgramParams {
  root: { uri: string };
  textDocument: { uri: string; version: number };
  contentChanges: TextDocumentContentChangeEvent[];
  startFrom: { file: string; line: number };
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
}

export interface PreviewCompileProgramResult {
  textDocument: { uri: string; version: number };
  program?: SparkProgram;
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
  outdated?: boolean;
}

export class PreviewCompileProgramMessage {
  static readonly method = "compiler/previewCompile";
  static readonly type = new MessageProtocolRequestType<
    PreviewCompileProgramMethod,
    PreviewCompileProgramParams,
    PreviewCompileProgramResult
  >(PreviewCompileProgramMessage.method);
}

export namespace PreviewCompileProgramMessage {
  export interface Request extends RequestMessage<
    PreviewCompileProgramMethod,
    PreviewCompileProgramParams,
    PreviewCompileProgramResult
  > {}
  export type Response = ResponseMessage<
    PreviewCompileProgramMethod,
    PreviewCompileProgramResult
  >;
}

export type LocateProgramMethod = typeof LocateProgramMessage.method;

export type LocateQuery =
  | { addressAt: { uri: string; line: number; query?: AddressQuery } }
  | { locationOf: ProgramAddress }
  | { beatAt: { uri: string; line: number; query?: AddressQuery } };

export interface LocateProgramParams {
  program: string;
  queries: LocateQuery[];
}

export type LocateProgramResult = (
  | ProgramAddress
  | SourceLocation
  | LineBeat
  | null
)[];

export class LocateProgramMessage {
  static readonly method = "compiler/locate";
  static readonly type = new MessageProtocolRequestType<
    LocateProgramMethod,
    LocateProgramParams,
    LocateProgramResult
  >(LocateProgramMessage.method);
}

export namespace LocateProgramMessage {
  export interface Request extends RequestMessage<
    LocateProgramMethod,
    LocateProgramParams,
    LocateProgramResult
  > {}
  export type Response = ResponseMessage<
    LocateProgramMethod,
    LocateProgramResult
  >;
}
