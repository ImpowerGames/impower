import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { WriteImageInstruction } from "./WriteImageMessage";

export type StyleBendsMethod = typeof StyleBendsMessage.method;

export interface StylePictureWrite {
  picture: string;
  from?: string;
  instructions: WriteImageInstruction[];
  instant: boolean;
}

export interface StylePictureChoice {
  element: string;
  target: string;
  initial?: StylePictureWrite[];
  writes: StylePictureWrite[];
}

export interface StyleBendsParams {
  bend: number;
  choices: StylePictureChoice[];
}

export class StyleBendsMessage {
  static readonly method = "ui/style-bends";
  static readonly type = new MessageProtocolRequestType<
    StyleBendsMethod,
    StyleBendsParams,
    string[]
  >(StyleBendsMessage.method);
}

export interface StyleBendsMessageMap extends Record<string, [any, any]> {
  [StyleBendsMessage.method]: [
    ReturnType<typeof StyleBendsMessage.type.request>,
    ReturnType<typeof StyleBendsMessage.type.response>,
  ];
}
