import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { ResponseMessage } from "@impower/jsonrpc/src/common/types/ResponseMessage";
import type { SparkdownCompilerConfig } from "../types/configTypes";
import type { File } from "../types/programTypes";
import type { DidChangeTextDocumentParams } from "../types/documentTypes";
import type { Range } from "../types/diagnosticTypes";
import type { SimulationFailure, SimulationError } from "../../route";
import type { ProgramAddress } from "../types/programAddress";

export type CompilerInitializeMethod = typeof CompilerInitializeMessage.method;

export interface CompilerInitializeParams {
  profilerId: string;
}

export interface CompilerInitializeResult {}

export class CompilerInitializeMessage {
  static readonly method = "compiler/initialize";
  static readonly type = new MessageProtocolRequestType<
    CompilerInitializeMethod,
    CompilerInitializeParams,
    CompilerInitializeResult
  >(CompilerInitializeMessage.method);
}

export namespace CompilerInitializeMessage {
  export interface Request extends RequestMessage<
    CompilerInitializeMethod,
    CompilerInitializeParams
  > {}
}

export type CompilerInitializedMethod =
  typeof CompilerInitializedMessage.method;

export interface CompilerInitializedParams {}

export class CompilerInitializedMessage {
  static readonly method = "compiler/initialized";
  static readonly type = new MessageProtocolNotificationType<
    CompilerInitializedMethod,
    CompilerInitializedParams
  >(CompilerInitializedMessage.method);
}

export namespace CompilerInitializedMessage {
  export interface Notification extends NotificationMessage<
    CompilerInitializedMethod,
    CompilerInitializedParams
  > {}
}

export type ConfigureCompilerMethod = typeof ConfigureCompilerMessage.method;

export interface ConfigureCompilerParams extends SparkdownCompilerConfig {}

export type ConfigureCompilerResult = string;

export class ConfigureCompilerMessage {
  static readonly method = "compiler/configure";
  static readonly type = new MessageProtocolRequestType<
    ConfigureCompilerMethod,
    ConfigureCompilerParams,
    ConfigureCompilerResult
  >(ConfigureCompilerMessage.method);
}

export namespace ConfigureCompilerMessage {
  export interface Request extends RequestMessage<
    ConfigureCompilerMethod,
    ConfigureCompilerParams,
    ConfigureCompilerResult
  > {}
  export type Response = ResponseMessage<
    ConfigureCompilerMethod,
    ConfigureCompilerResult
  >;
}

export type AddCompilerFileMethod = typeof AddCompilerFileMessage.method;

export interface AddCompilerFileParams {
  file: File;
}

export type AddCompilerFileResult = boolean;

export class AddCompilerFileMessage {
  static readonly method = "compiler/addFile";
  static readonly type = new MessageProtocolRequestType<
    AddCompilerFileMethod,
    AddCompilerFileParams,
    AddCompilerFileResult
  >(AddCompilerFileMessage.method);
}

export namespace AddCompilerFileMessage {
  export interface Request extends RequestMessage<
    AddCompilerFileMethod,
    AddCompilerFileParams,
    AddCompilerFileResult
  > {}
  export type Response = ResponseMessage<
    AddCompilerFileMethod,
    AddCompilerFileResult
  >;
}

export type UpdateCompilerFileMethod = typeof UpdateCompilerFileMessage.method;

export interface UpdateCompilerFileParams {
  file: File;
}

export type UpdateCompilerFileResult = boolean;

export class UpdateCompilerFileMessage {
  static readonly method = "compiler/updateFile";
  static readonly type = new MessageProtocolRequestType<
    UpdateCompilerFileMethod,
    UpdateCompilerFileParams,
    UpdateCompilerFileResult
  >(UpdateCompilerFileMessage.method);
}

export namespace UpdateCompilerFileMessage {
  export interface Request extends RequestMessage<
    UpdateCompilerFileMethod,
    UpdateCompilerFileParams,
    UpdateCompilerFileResult
  > {}
  export type Response = ResponseMessage<
    UpdateCompilerFileMethod,
    UpdateCompilerFileResult
  >;
}

export type RemoveCompilerFileMethod = typeof RemoveCompilerFileMessage.method;

export interface RemoveCompilerFileParams {
  file: { uri: string };
}

export type RemoveCompilerFileResult = boolean;

export class RemoveCompilerFileMessage {
  static readonly method = "compiler/removeFile";
  static readonly type = new MessageProtocolRequestType<
    RemoveCompilerFileMethod,
    RemoveCompilerFileParams,
    RemoveCompilerFileResult
  >(RemoveCompilerFileMessage.method);
}

export namespace RemoveCompilerFileMessage {
  export interface Request extends RequestMessage<
    RemoveCompilerFileMethod,
    RemoveCompilerFileParams,
    RemoveCompilerFileResult
  > {}
  export type Response = ResponseMessage<
    RemoveCompilerFileMethod,
    RemoveCompilerFileResult
  >;
}

export type RemovedCompilerFileMethod =
  typeof RemovedCompilerFileMessage.method;

export interface RemovedCompilerFileParams {
  textDocument: { uri: string };
}

export class RemovedCompilerFileMessage {
  static readonly method = "compiler/didRemove";
  static readonly type = new MessageProtocolNotificationType<
    RemovedCompilerFileMethod,
    RemovedCompilerFileParams
  >(RemovedCompilerFileMessage.method);
}

export namespace RemovedCompilerFileMessage {
  export interface Notification extends NotificationMessage<
    RemovedCompilerFileMethod,
    RemovedCompilerFileParams
  > {}
}

export type UpdateCompilerDocumentMethod =
  typeof UpdateCompilerDocumentMessage.method;

export interface UpdateCompilerDocumentParams extends DidChangeTextDocumentParams {}

export type UpdateCompilerDocumentResult = boolean;

export class UpdateCompilerDocumentMessage {
  static readonly method = "compiler/updateDocument";
  static readonly type = new MessageProtocolRequestType<
    UpdateCompilerDocumentMethod,
    UpdateCompilerDocumentParams,
    UpdateCompilerDocumentResult
  >(UpdateCompilerDocumentMessage.method);
}

export namespace UpdateCompilerDocumentMessage {
  export interface Request extends RequestMessage<
    UpdateCompilerDocumentMethod,
    UpdateCompilerDocumentParams,
    UpdateCompilerDocumentResult
  > {}
  export type Response = ResponseMessage<
    UpdateCompilerDocumentMethod,
    UpdateCompilerDocumentResult
  >;
}

export type SelectCompilerDocumentMethod =
  typeof SelectCompilerDocumentMessage.method;

export interface SelectCompilerDocumentParams {
  textDocument: { uri: string };
  selectedRange: Range;
  docChanged: boolean;
  userEvent?: boolean;
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
  programOutdated?: boolean;
}

export type SelectCompilerDocumentResult = {
  textDocument: { uri: string };
  selectedRange: Range;
  docChanged: boolean;
  userEvent?: boolean;
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
  programOutdated?: boolean;
};

export class SelectCompilerDocumentMessage {
  static readonly method = "compiler/select";
  static readonly type = new MessageProtocolRequestType<
    SelectCompilerDocumentMethod,
    SelectCompilerDocumentParams,
    SelectCompilerDocumentResult
  >(SelectCompilerDocumentMessage.method);
}

export namespace SelectCompilerDocumentMessage {
  export interface Request extends RequestMessage<
    SelectCompilerDocumentMethod,
    SelectCompilerDocumentParams,
    SelectCompilerDocumentResult
  > {}
  export type Response = ResponseMessage<
    SelectCompilerDocumentMethod,
    SelectCompilerDocumentResult
  >;
}

export type SelectedCompilerDocumentMethod =
  typeof SelectedCompilerDocumentMessage.method;

export interface SelectedCompilerDocumentParams {
  textDocument: { uri: string };
  selectedRange: Range;
  docChanged: boolean;
  userEvent?: boolean;
  checkpoint?: string;
  simulationFailure?: SimulationFailure;
  simulatedAddress?: ProgramAddress | null;
  simulatedProgramId?: string;
  simulationErrors?: SimulationError[];
  programOutdated?: boolean;
}

export class SelectedCompilerDocumentMessage {
  static readonly method = "compiler/didSelect";
  static readonly type = new MessageProtocolNotificationType<
    SelectedCompilerDocumentMethod,
    SelectedCompilerDocumentParams
  >(SelectedCompilerDocumentMessage.method);
}

export namespace SelectedCompilerDocumentMessage {
  export interface Notification extends NotificationMessage<
    SelectedCompilerDocumentMethod,
    SelectedCompilerDocumentParams
  > {}
}
