import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";

export type WordsPaintedMethod = typeof WordsPaintedMessage.method;

export interface WordsPaintedParams {}

export class WordsPaintedMessage {
  static readonly method = "ui/words-painted";
  static readonly type = new MessageProtocolRequestType<
    WordsPaintedMethod,
    WordsPaintedParams,
    null
  >(WordsPaintedMessage.method);
}

export interface WordsPaintedMessageMap extends Record<string, [any, any]> {
  [WordsPaintedMessage.method]: [
    ReturnType<typeof WordsPaintedMessage.type.request>,
    ReturnType<typeof WordsPaintedMessage.type.response>,
  ];
}
