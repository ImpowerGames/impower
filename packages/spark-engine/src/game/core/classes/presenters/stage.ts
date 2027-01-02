import type { LayoutInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions } from "./Presenter";
import { changesTextLayout, layoutEvents } from "./textLayouts";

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

function applyLayoutDirectives(
  game: Game,
  layout: LayoutInstruction[],
  instant?: boolean,
): void {
  if (layout.length > 0) {
    const settle =
      !!instant || game.module.ui.still || Boolean(game.context.system.simulating);
    game.module.ui.composeWait(
      game.module.ui.applyLayoutInstructions(layout, settle),
    );
  }
}

export function applyLayoutsBeforeClear(
  game: Game,
  instructions: Instructions,
  instant?: boolean,
): LayoutInstruction[] {
  const layout = layoutEvents(instructions);
  const above = instructions.layoutsAbove ?? 0;
  const own = layout.slice(above);
  applyLayoutDirectives(game, layout.slice(0, above), instant);
  if (!changesTextLayout(game, { ...instructions, layout: own })) {
    return own;
  }
  applyLayoutDirectives(game, own, instant);
  return [];
}

export function writeStage(
  game: Game,
  instructions: Instructions,
  instant?: boolean,
  time?: number,
  layouts = layoutEvents(instructions),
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

  applyLayoutDirectives(game, layouts, instant);

  game.module.ui.streams.show(Boolean(instant), time);
  if (textOnly) {
    game.module.ui.casts.showText();
  } else {
    game.module.ui.casts.show(Boolean(instant), time);
  }

  game.module.ui.refreshLayouts();
}
