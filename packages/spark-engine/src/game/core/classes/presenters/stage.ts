import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions } from "./Presenter";

export function clearStage(
  game: Game,
  instructions: Instructions,
  transientLayers: string[],
  { preview, instant }: Pick<PresentOptions, "preview" | "instant">,
  kept: readonly string[] = [],
): void {
  if (!instructions.extended) {
    const written = new Set(
      Object.keys(instructions.image ?? {}).map((key) =>
        key.replace(/#\d+$/, ""),
      ),
    );
    const cleared = transientLayers.filter((layer) => !written.has(layer));
    game.module.ui.image.clearMarked(cleared, true);
    game.module.ui.redrawStylePictures(cleared);
  }
  game.module.ui.image.restoreCleared(instructions, Boolean(preview) && !instant, kept);
}

export function applyLayoutDirectives(
  game: Game,
  instructions: Instructions,
  instant?: boolean,
): void {
  if (instructions.layout) {
    const settle =
      !!instant || game.module.ui.still || Boolean(game.context.system.simulating);
    game.module.ui.composeWait(
      game.module.ui.applyLayoutInstructions(instructions.layout, settle),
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
): void {
  if (textOnly) {
    game.module.ui.settleBeatPictures();
  } else {
    game.module.ui.noteImageRecordsBeforeWrite();
    if (instructions.image) {
      Object.entries(instructions.image).forEach(([target, events]) =>
        game.module.ui.image.write(
          target,
          events,
          instant,
          time,
          instructions.speaker?.character,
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
