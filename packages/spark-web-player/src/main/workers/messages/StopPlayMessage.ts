import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RoutePinsChange } from "@impower/spark-editor-protocol/src/protocols/preview/ChangeRoutePinsMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { PlayedValues } from "@impower/sparkdown/src/program/playedValues";
import type { DocumentLocation } from "@impower/spark-engine/src/game/core/types/DocumentLocation";

export type StopPlayMethod = typeof StopPlayMessage.method;

export interface StopPlayParams {
  run?: number;
}

export type PlayedRecord = { change: RoutePinsChange } | { lost: true };

export type PlayedValuesRecord = { run: PlayedValues } | { lost: true };

export interface StopPlayResult {
  location: DocumentLocation | null;
  choices?: number;
  played?: PlayedRecord;
  playedValues?: PlayedValuesRecord;
}

export class StopPlayMessage {
  static readonly method = "player/stopPlay";
  static readonly type = new MessageProtocolRequestType<
    StopPlayMethod,
    StopPlayParams,
    StopPlayResult
  >(StopPlayMessage.method);
}

export namespace StopPlayMessage {
  export interface Request
    extends RequestMessage<StopPlayMethod, StopPlayParams, StopPlayResult> {}
}
