import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";

export type StartWordsMethod = typeof StartWordsMessage.method;

export type WordsWait = "resize" | "motion";

export interface WaitingText {
  elements: string[];
  waits: WordsWait;
  until: string[];
  hold?: number;
  arrives?: true;
  told?: true;
}

export interface StartWordsParams {
  texts: WaitingText[];
  line?: number;
}

export interface WordStarts extends Partial<Record<WordsWait, number>> {
  line: number;
  own?: Record<string, number>;
}

export class StartWordsMessage {
  static readonly method = "ui/start-words";
  static readonly type = new MessageProtocolRequestType<
    StartWordsMethod,
    StartWordsParams,
    WordStarts
  >(StartWordsMessage.method);
}

export interface StartWordsMessageMap extends Record<string, [any, any]> {
  [StartWordsMessage.method]: [
    ReturnType<typeof StartWordsMessage.type.request>,
    ReturnType<typeof StartWordsMessage.type.response>,
  ];
}
