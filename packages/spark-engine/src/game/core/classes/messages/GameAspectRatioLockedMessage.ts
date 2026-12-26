import { MessageProtocolNotificationType } from "@impower/jsonrpc/src/common/classes/MessageProtocolNotificationType";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { GameAspectRatio } from "./ResizeGameMessage";

export type GameAspectRatioLockedMethod =
  typeof GameAspectRatioLockedMessage.method;

export interface GameAspectRatioLockedParams {
  aspectRatio: GameAspectRatio | null;
}

export class GameAspectRatioLockedMessage {
  static readonly method = "game/aspectRatioLocked";
  static readonly type = new MessageProtocolNotificationType<
    GameAspectRatioLockedMethod,
    GameAspectRatioLockedParams
  >(GameAspectRatioLockedMessage.method);
}

export namespace GameAspectRatioLockedMessage {
  export interface Notification extends NotificationMessage<
    GameAspectRatioLockedMethod,
    GameAspectRatioLockedParams
  > {}
}
