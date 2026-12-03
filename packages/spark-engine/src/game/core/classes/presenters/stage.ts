import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";

export function clearStage(
  game: Game,
  instructions: Instructions,
  transientLayers: string[],
): void {
  if (!instructions.extended) {
    game.module.ui.image.clearMarked(
      transientLayers.filter((layer) => !instructions.image?.[layer]),
    );
  }
  game.module.ui.image.restoreCleared(instructions);
}

export function applyLayoutDirectives(
  game: Game,
  instructions: Instructions,
  instant?: boolean,
): void {
  if (instructions.layout) {
    const settle =
      !!instant || game.module.ui.still || Boolean(game.context.system.simulating);
    Object.values(instructions.layout).forEach((events) =>
      game.module.ui.composeWait(
        game.module.ui.applyLayoutInstructions(events, settle),
      ),
    );
  }
}

export function writeStage(
  game: Game,
  instructions: Instructions,
  instant?: boolean,
  time?: number,
  layoutsApplied = false,
  textOnly = false,
  recorded = false,
): void {
  if (textOnly) {
    game.module.ui.settleLinePictures();
  } else {
    if (instructions.image) {
      const replay = recorded ? game.module.ui.emptyStyleImageHolders() : undefined;
      Object.entries(instructions.image).forEach(([target, events]) =>
        game.module.ui.image.write(
          target,
          events,
          instant,
          time,
          instructions.speaker?.character,
          replay,
        ),
      );
    }
  }

  game.module.ui.speak(instructions.speech, instant, time);

  if (!layoutsApplied) {
    applyLayoutDirectives(game, instructions, instant);
  }

  game.module.ui.streams.show(Boolean(instant), time);
  if (textOnly) {
    game.module.ui.casts.showText();
  } else {
    game.module.ui.casts.show(Boolean(instant), time);
  }

  game.module.ui.refreshLayouts();
}
