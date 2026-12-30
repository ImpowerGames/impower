import type { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { NoGameError } from "@impower/spark-engine/src/worker/installGameWorker";
import { EditSaveMessage } from "./messages/EditSaveMessage";
import { PlayableSaveMessage } from "./messages/PlayableSaveMessage";
import { SaveListingMessage } from "./messages/SaveListingMessage";
import { SaveRefusalsMessage } from "./messages/SaveRefusalsMessage";
import { SaveStartingValuesMessage } from "./messages/SaveStartingValuesMessage";

export const answerSaveRequest = (
  connection: MessageConnection,
  message: unknown,
  currentGame: () => Game | undefined,
): boolean => {
  const gameHeld = (): Game => {
    const held = currentGame();
    if (!held) {
      throw new NoGameError();
    }
    return held;
  };
  if (SaveRefusalsMessage.type.isRequest(message)) {
    connection.sendResponse(message, () => {
      const game = gameHeld();
      const refusals: Record<string, string> = {};
      for (const { id, data } of message.params.saves) {
        const refusal = game.saveRefusal(data);
        if (refusal) {
          refusals[id] = refusal;
        }
      }
      return { refusals };
    });
    return true;
  }
  if (SaveListingMessage.type.isRequest(message)) {
    connection.sendResponse(message, () => {
      const game = gameHeld();
      return {
        listed: game.saveListing(
          message.params.save,
          message.params.start,
          message.params.keep,
        ),
      };
    });
    return true;
  }
  if (SaveStartingValuesMessage.type.isRequest(message)) {
    connection.sendResponse(message, () => {
      const game = gameHeld();
      return { values: game.saveStartingValuesOf(message.params.save, message.params.start) };
    });
    return true;
  }
  if (EditSaveMessage.type.isRequest(message)) {
    connection.sendResponse(message, () => {
      const game = gameHeld();
      return { save: game.editSave(message.params.save, message.params.key, message.params.value) };
    });
    return true;
  }
  if (PlayableSaveMessage.type.isRequest(message)) {
    connection.sendResponse(message, () => {
      const game = gameHeld();
      return { save: game.playableSave(message.params.save) };
    });
    return true;
  }
  return false;
};
