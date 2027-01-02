import type { Game } from "../classes/Game";
import type { Instructions } from "../types/Instructions";

export const changesOnlyStage = (instructions: Instructions): boolean => {
  const { text, writes, audio, choices, load, cutscene, hold, waits, pause, end, wordsAfter } = instructions;
  return ![text, writes, audio, choices?.length, load, cutscene, hold, waits, pause, end, wordsAfter].some(Boolean);
};

export const passedAlone = ({ module: { assets } }: Game, moved: boolean): void => {
  assets.onBeatDisplayed(true);
  if (moved) {
    assets.onBeatSettled();
  }
};

export const joinLines = (game: Game, joins: boolean): void => {
  if (game.module.ui.joinPassing(joins)) {
    passedAlone(game, true);
  }
};

export const whenSent = ({ module: { ui } }: Game, work: () => void): void =>
  ui.afterCompose(() => {
    if (!ui.passing) {
      work();
    }
  });
