import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import {
  GameEncounteredRuntimeErrorMessage,
  type GameEncounteredRuntimeErrorParams,
} from "@impower/spark-engine/src/game/core/classes/messages/GameEncounteredRuntimeError";
import {
  GamePrintedMessage,
  type GamePrintedParams,
} from "@impower/spark-engine/src/game/core/classes/messages/GamePrintedMessage";
import { ErrorType } from "@impower/spark-engine/src/game/core/enums/ErrorType";

export type ConsoleMessage = NotificationMessage<
  string,
  GamePrintedParams | GameEncounteredRuntimeErrorParams
>;

export const isConsoleMessage = (
  message: unknown,
): message is ConsoleMessage =>
  GamePrintedMessage.type.isNotification(message) ||
  (GameEncounteredRuntimeErrorMessage.type.isNotification(message) &&
    message.params.type === ErrorType.Warning &&
    message.params.state === "running");
