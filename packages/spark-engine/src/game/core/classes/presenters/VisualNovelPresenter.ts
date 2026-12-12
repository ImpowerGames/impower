import { holdsWords } from "../../../modules/ui/utils/streamTemplate";
import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions, Presenter } from "./Presenter";
import { applyLayoutDirectives, clearStage, writeStage } from "./stage";
import {
  keptThroughMenu,
  menuLeavesWithItsLayout,
  opensTextLayout,
  presentsText,
} from "./textLayouts";

export function writeBeatText(
  ui: Game["module"]["ui"],
  instructions: Instructions,
  instant = false,
  time?: number,
): Promise<void>[] {
  return Object.entries(instructions.text ?? {}).map(([target, events]) =>
    ui.text.change(
      "line write",
      target,
      events,
      instant,
      time,
      instant ? 0 : (instructions.extended?.[target] ?? 0),
    ),
  );
}

export class VisualNovelPresenter implements Presenter {
  protected _game: Game;

  protected _instructions: Instructions;

  protected _options: PresentOptions;

  protected _transientLayers: string[];

  constructor(game: Game, instructions: Instructions, options: PresentOptions) {
    this._game = game;
    this._instructions = instructions;
    this._options = options;
    this._transientLayers = game.module.ui.getTransientTargets();
  }

  present(time?: number): void {
    const game = this._game;
    const presentation = game.module.ui.beginPresentation();
    const composed = game.module.ui.beginCompose();
    game.module.ui.composeSource(this._instructions.source);
    const written = this.writeUI(time);
    if (composed) {
      void game.module.ui.endCompose(time != null ? { time } : {});
    }
    this.redeliverAfterLayouts(presentation, written);
  }

  finish(): void {
    const indicatorStyle: Record<string, string | null> = {};
    indicatorStyle["transition"] = null;
    indicatorStyle["opacity"] = "1";
    indicatorStyle["animation-play-state"] = this._options.preview
      ? "paused"
      : "running";
    this._game.module.ui.style.updateWaiting(
      "continue_indicator",
      indicatorStyle,
    );
  }

  protected writeUI(time?: number): string[][] {
    const game = this._game;
    const instructions = this._instructions;
    const instant = this._options.instant;
    const kept = keptThroughMenu(game, instructions, this._transientLayers);
    const transientLayers = this._transientLayers.filter(
      (target) => !kept.includes(target),
    );
    const extended = Boolean(instructions.extended);

    const stage = this._options.stage;
    const textOnly = Boolean(this._options.textOnly);

    const layoutsFirst = stage && !textOnly && opensTextLayout(game, instructions);
    if (layoutsFirst) {
      applyLayoutDirectives(game, instructions, instant);
    }

    if (!extended || instructions.text) {
      const written = Object.keys(instructions.text ?? {});
      game.module.ui.text.change(
        "line clear",
        transientLayers.filter(
          (target) => !written.includes(target) || !holdsWords(instructions.text?.[target]),
        ),
      );
      game.module.ui.text.change("line replace", written);
    }
    if (stage && !textOnly) {
      clearStage(game, instructions, transientLayers);
    }

    game.module.ui.reveal();

    this.writeContent(instant, time);
    const written = this.textElementIds();

    if (stage) {
      writeStage(game, instructions, instant, time, layoutsFirst, textOnly);
    }
    return written;
  }

  chose(index: number): void {
    const ui = this._game.module.ui;
    const choiceTargets = this._instructions.choices;
    const target = choiceTargets?.[index];
    if (!choiceTargets || !target) {
      return;
    }
    for (const option of choiceTargets) {
      ui.unobserve("click", option);
    }
    if (menuLeavesWithItsLayout(this._game)) {
      return;
    }
    ui.text.change("choose", choiceTargets);
    ui.image.clearAll(choiceTargets);
    ui.hideAll(choiceTargets);
  }

  focus(index: number | null): void {
    const choiceTargets = this._instructions.choices;
    if (choiceTargets) {
      this._game.module.ui.markFocused(choiceTargets, index);
    }
  }

  protected writeContent(instant?: boolean, time?: number): void {
    this.writeIndicator(instant);
    this.bindChoices();
    writeBeatText(this._game.module.ui, this._instructions, instant, time);
  }

  protected writeIndicator(instant?: boolean): void {
    const game = this._game;
    const autoAdvance = this._instructions?.auto;

    const indicatorStyle: Record<string, string | null> = {};
    if (autoAdvance || game.shownEnding) {
      indicatorStyle["display"] = "none";
    } else {
      indicatorStyle["transition"] = "none";
      indicatorStyle["opacity"] = instant ? "1" : "0";
      indicatorStyle["animation-play-state"] = "paused";
      indicatorStyle["display"] = null;
    }
    game.module.ui.style.updateWaiting("continue_indicator", indicatorStyle);
  }

  protected bindChoices(): void {
    const game = this._game;
    const choose = this._options.choose;

    const choiceTargets = this._instructions.choices;
    if (choiceTargets) {
      choiceTargets.forEach((target, index) => {
        const handleClick = (): void => {
          if (game.ending) {
            return;
          }
          choose(index);
        };
        game.module.ui.observe("click", target, handleClick);
      });
    }
  }

  protected textTargets(): string[] {
    return [
      ...Object.keys(this._instructions.text ?? {}),
      ...(this._instructions.choices ?? []),
    ];
  }

  protected textElementIds(): string[][] {
    const ui = this._game.module.ui;
    return this.textTargets().map((target) => ui.findIds(target));
  }

  protected redeliverAfterLayouts(
    presentation: number,
    written: string[][],
  ): void {
    const game = this._game;
    const ui = game.module.ui;
    if (
      !presentsText(this._instructions) ||
      game.context.system.simulating ||
      game.replaying
    ) {
      return;
    }
    const settled = ui.whenLayoutsSettled();
    if (!settled) {
      return;
    }
    void settled.then(() => {
      const targets = this.textTargets();
      const arrivals = this.textElementIds().flatMap((ids, index) => {
        const before = written[index] ?? [];
        const added = ids.filter((id) => !before.includes(id));
        if (added.length === 0) {
          return [];
        }
        const replaced = before.length === 0 || before.some((id) => !ids.includes(id));
        return [{ target: targets[index]!, added: replaced ? undefined : added }];
      });
      if (!ui.isCurrentPresentation(presentation) || arrivals.length === 0) {
        return;
      }
      const composed = ui.beginCompose();
      this.writeIndicator(true);
      this.bindChoices();
      for (const { target, added } of arrivals) {
        void (added
          ? ui.text.restoreOnto(
              target,
              ui.textElements(target).filter((el) => added.includes(el.id)),
            )
          : ui.text.restore(target));
      }
      ui.reveal();
      ui.refreshLayouts();
      if (composed) {
        void ui.endCompose({});
      }
    });
  }
}
