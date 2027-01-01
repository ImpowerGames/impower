import type { Game } from "../../src/game/core/classes/Game";
import type { GameSaveStore } from "../../src/game/core/saves/GameSaveStore";

const deepFreeze = (value: unknown): void => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
};

export const freezingHeldItems = (game: Game): Game => {
  const saves: GameSaveStore = game["_saves"];
  const buildCheckpoint = saves.buildCheckpoint.bind(saves);
  saves.buildCheckpoint = () => {
    const body = buildCheckpoint();
    body.parts.flatMap(({ items }) => Object.values(items)).forEach(deepFreeze);
    return body;
  };
  return game;
};
