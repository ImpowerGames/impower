import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions, Presenter } from "./Presenter";
import { applyLayoutDirectives, clearStage, writeStage } from "./stage";
import { changesTextLayout } from "./textLayouts";
import { planBeatWrites, prepareBeatWrites, writeBeatWrites } from "./beatWrites";

export class StagePresenter implements Presenter {
  protected _game: Game;

  protected _instructions: Instructions;

  protected _options: PresentOptions;

  constructor(game: Game, instructions: Instructions, options: PresentOptions) {
    this._game = game;
    this._instructions = instructions;
    this._options = options;
  }

  present(time?: number): void {
    const ui = this._game.module.ui;
    ui.beginPresentation();
    const composed = ui.beginCompose("beat", this._options.beat);
    ui.composeSource(this._instructions.source);
    const textOnly = Boolean(this._options.textOnly);
    const layoutsFirst = !textOnly && changesTextLayout(this._game, this._instructions);
    if (layoutsFirst) {
      applyLayoutDirectives(this._game, this._instructions, this._options.instant);
    }
    const writePlan = planBeatWrites(
      this._instructions.writes,
      Boolean(this._options.instant),
    );
    prepareBeatWrites(ui, writePlan);
    if (!textOnly) {
      clearStage(this._game, this._instructions, ui.getTransientTargets());
    }
    ui.reveal();
    writeBeatWrites(ui, this._instructions, this._options.instant, time);
    writeStage(this._game, this._instructions, this._options.instant, time, layoutsFirst, textOnly);
    if (composed) {
      void ui.endCompose(time != null ? { time } : {});
    }
  }

  finish(): void {}
}
