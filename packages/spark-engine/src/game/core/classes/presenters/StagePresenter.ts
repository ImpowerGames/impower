import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions, Presenter } from "./Presenter";
import { applyLayoutDirectives, clearStage, writeStage } from "./stage";
import { changesTextLayout } from "./textLayouts";
import { resolvedBeatWrites, writeBeatWrites } from "./VisualNovelPresenter";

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
    const resolvedWrites = resolvedBeatWrites(this._instructions.writes);
    const writeTargets = resolvedWrites.write.map(([target]) => target);
    const eraseTargets = resolvedWrites.erase;
    if (writeTargets.length > 0) {
      ui.text.change("line replace", writeTargets);
    }
    if (eraseTargets.length > 0) {
      ui.text.change("text erase", eraseTargets);
    }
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
