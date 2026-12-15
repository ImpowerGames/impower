import type { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";

export const nextBeat = (game: Game): Instructions | undefined => {
  const engine = game as any;
  const interpreter = engine.module.interpreter;
  for (
    let guard = 0;
    guard < 1000 &&
    ["ready", "paused"].includes(game.vm.standing().status) &&
    !interpreter.shouldFlush();
    guard += 1
  ) {
    const run = game.vm.run({
      steps: 1,
      tunnelAtBase: engine._tunnelEndsAtBase ? "end" : "error",
    });
    engine.noteRun(run, false);
    const shown = engine.constructor.shownBy(run.stop);
    if (shown) {
      interpreter.queue(
        shown.display,
        shown.choices.map((choice: { styledText: string }) => choice.styledText),
        shown.styledText,
      );
    }
  }
  return interpreter.flush();
};
