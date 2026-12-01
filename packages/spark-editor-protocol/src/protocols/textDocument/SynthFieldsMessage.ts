import type { Range, TextDocumentIdentifier } from "vscode-languageserver-protocol";
import { MessageProtocolRequestType } from "../MessageProtocolRequestType";

export interface SynthFieldsParams {
  textDocument: TextDocumentIdentifier;
}

export interface SynthField {
  name: string;
  line: number;
  path: string;
  range: Range;
  text: string;
  value: number;
  step: number;
  min: number;
  max: number;
  calculated?: true;
}

export type SynthFieldsResult = { version: number; fields: SynthField[] } | null;

export class SynthFieldsMessage {
  static readonly method = "textDocument/synthFields";
  static readonly type = new MessageProtocolRequestType<
    typeof SynthFieldsMessage.method,
    SynthFieldsParams,
    SynthFieldsResult
  >(SynthFieldsMessage.method);
}
