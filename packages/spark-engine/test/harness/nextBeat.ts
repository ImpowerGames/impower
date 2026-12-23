import type { Game } from "../../src/game/core/classes/Game";
import { shownBy } from "../../src/game/core/execution/StoryRunner";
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
      tunnelAtBase: engine._runner.tunnelAtBase,
    });
    engine._runner.noteRun(run, false);
    const shown = shownBy(run.stop);
    if (shown) {
      interpreter.queue(
        shown.display,
        shown.choices.map((choice) => choice.parts),
        shown.parts,
      );
    }
  }
  return interpreter.flush();
};
