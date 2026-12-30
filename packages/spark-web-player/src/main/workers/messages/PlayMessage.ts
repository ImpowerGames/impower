import { MessageProtocolRequestType } from "@impower/jsonrpc/src/common/classes/MessageProtocolRequestType";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { SimulationError } from "@impower/sparkdown/src/route";
import type { PlayedRecord, PlayedValuesRecord } from "./StopPlayMessage";

export type PlayMethod = typeof PlayMessage.method;

export interface PlayParams {
  program: string;
  startFrom?: { file: string; line: number };
  restarted?: boolean;
  save?: string;
}

export interface PlayResult {
  built: boolean;
  compiled?: boolean;
  run?: number;
  errors?: SimulationError[];
  refusal?: string;
  played?: PlayedRecord;
  playedValues?: PlayedValuesRecord;
}

export const NO_BEAT_REFUSAL = "This line shows no beat to play.";

export const OUTSIDE_EVERY_SCENE_REFUSAL =
  "This line is outside every scene. Put the cursor in a scene to play from there.";

export class PlayMessage {
  static readonly method = "player/play";
  static readonly type = new MessageProtocolRequestType<
    PlayMethod,
    PlayParams,
    PlayResult
  >(PlayMessage.method);
}

export namespace PlayMessage {
  export interface Request
    extends RequestMessage<PlayMethod, PlayParams, PlayResult> {}
}
