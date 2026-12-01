import type { Range, TextDocumentIdentifier } from "vscode-languageserver-protocol";
import { MessageProtocolRequestType } from "../MessageProtocolRequestType";

export interface SynthFieldsParams {
  textDocument: TextDocumentIdentifier;
}

interface SynthFieldBase {
  name: string;
  line: number;
  path: string;
  range: Range;
  text: string;
  step: number;
  min: number;
  max: number;
}

export type SynthField =
  | (SynthFieldBase & { calculated?: undefined; value: number })
  | (SynthFieldBase & { calculated: true; value?: undefined });

export type SynthFieldsResult = { version: number; fields: SynthField[] } | null;

export class SynthFieldsMessage {
  static readonly method = "textDocument/synthFields";
  static readonly type = new MessageProtocolRequestType<
    typeof SynthFieldsMessage.method,
    SynthFieldsParams,
    SynthFieldsResult
  >(SynthFieldsMessage.method);
}
