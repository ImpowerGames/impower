import type { RequestMessage } from "../../types/base/RequestMessage";
import type { ResponseMessage } from "../../types/base/ResponseMessage";
import { MessageProtocolRequestType } from "../MessageProtocolRequestType";
import type { PlayedValuesParams } from "./SetStartingValuesMessage";

export type RecordPlayedValuesMethod = typeof RecordPlayedValuesMessage.method;

export interface RecordPlayedValuesParams {
  played: PlayedValuesParams;
}

export interface RecordPlayedValuesResult {}

export class RecordPlayedValuesMessage {
  static readonly method = "preview/recordPlayedValues";
  static readonly type = new MessageProtocolRequestType<
    RecordPlayedValuesMethod,
    RecordPlayedValuesParams,
    RecordPlayedValuesResult
  >(RecordPlayedValuesMessage.method);
}

export namespace RecordPlayedValuesMessage {
  export interface Request extends RequestMessage<
    RecordPlayedValuesMethod,
    RecordPlayedValuesParams,
    RecordPlayedValuesResult
  > {}
  export type Response = ResponseMessage<
    RecordPlayedValuesMethod,
    RecordPlayedValuesResult
  >;
}
