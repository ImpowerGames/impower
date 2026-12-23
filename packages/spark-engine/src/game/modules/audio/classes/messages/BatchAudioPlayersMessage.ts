import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { BatchAudioPlayersParams } from "../../types/BatchAudioPlayersParams";

export type BatchAudioPlayersMethod = typeof BatchAudioPlayersMessage.method;

export class BatchAudioPlayersMessage {
  static readonly method = "audio/batch";
  static readonly type = new MessageProtocolRequestType<
    BatchAudioPlayersMethod,
    BatchAudioPlayersParams,
    BatchAudioPlayersParams
  >(BatchAudioPlayersMessage.method);
}

export interface BatchAudioPlayersMessageMap extends Record<
  string,
  [any, any]
> {
  [BatchAudioPlayersMessage.method]: [
    ReturnType<typeof BatchAudioPlayersMessage.type.request>,
    ReturnType<typeof BatchAudioPlayersMessage.type.response>,
  ];
}
