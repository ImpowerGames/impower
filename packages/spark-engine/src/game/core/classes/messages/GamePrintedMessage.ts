import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { DocumentLocation } from "../../types/DocumentLocation";

export type GamePrintedMethod = typeof GamePrintedMessage.method;

export interface GamePrintedParams {
  message: string;
  location: DocumentLocation;
}

export class GamePrintedMessage {
  static readonly method = "game/printed";
  static readonly type = new MessageProtocolNotificationType<
    GamePrintedMethod,
    GamePrintedParams
  >(GamePrintedMessage.method);
}

export namespace GamePrintedMessage {
  export interface Notification extends NotificationMessage<
    GamePrintedMethod,
    GamePrintedParams
  > {}
}
