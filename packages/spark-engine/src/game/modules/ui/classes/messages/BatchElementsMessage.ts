import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { DocumentLocation } from "../../../../core/types/DocumentLocation";

export type BatchElementsMethod = typeof BatchElementsMessage.method;

export interface BatchElementsParams {
  messages: IMessage[];
  beat?: number;
  follows?: number;
  time?: number;
  sweep?: boolean;
  swap?: boolean;
  settled?: boolean;
  passes?: boolean;
  after?: string[];
  waitsForSwap?: boolean;
  waitsForPictures?: IMessage[];
  openingPictures?: IMessage[];
  settledBy?: IMessage[];
  settledPictures?: IMessage[];
  source?: DocumentLocation;
}

export const isPlainBatch = (params: BatchElementsParams): boolean => params.beat === undefined;

export class BatchElementsMessage {
  static readonly method = "ui/batch";
  static readonly type = new MessageProtocolNotificationType<
    BatchElementsMethod,
    BatchElementsParams
  >(BatchElementsMessage.method);
}

export interface BatchElementsMessageMap extends Record<string, [any, any]> {
  [BatchElementsMessage.method]: [
    ReturnType<typeof BatchElementsMessage.type.notification>,
    undefined,
  ];
}
