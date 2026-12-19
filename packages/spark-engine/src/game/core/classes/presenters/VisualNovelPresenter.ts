import { holdsWords } from "../../../modules/ui/utils/streamTemplate";
import type { TextInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";
import type { Game } from "../Game";
import type { PresentOptions, Presenter } from "./Presenter";
import { applyLayoutDirectives, clearStage, writeStage } from "./stage";
import {
  changesTextLayout,
  keptThroughMenu,
  menuLeavesWithItsLayout,
  presentsText,
} from "./textLayouts";

export function resolvedBeatWrites(
  writes: Record<string, TextInstruction[]> | undefined,
): { write: [target: string, events: TextInstruction[]][]; erase: string[] } {
  const write: [string, TextInstruction[]][] = [];
  const erase: string[] = [];
  for (const [target, events] of Object.entries(writes ?? {})) {
    if (events.length === 0) continue;
    let start = 0;
    let erased = false;
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i]!;
      if (event.control === "erase") {
        erased = true;
        start = i + 1;
      } else if (event.replace) {
        erased = false;
        start = i;
      } else if (erased) {
        erased = false;
        start = i;
      }
    }
    if (erased || start >= events.length) {
      erase.push(target);
    } else {
      write.push([target, events.slice(start)]);
    }
  }
  return { write, erase };
}

export function writeBeatWrites(
  ui: Game["module"]["ui"],
  instructions: Instructions,
  instant = false,
  time?: number,
): Promise<void>[] {
  const { write } = resolvedBeatWrites(instructions.writes);
  return write.map(([target, events]) =>
    ui.text.change("line write", target, events, instant, time, 0),
  );
}

export function writeBeatText(
  ui: Game["module"]["ui"],
  instructions: Instructions,
  instant = false,
  time?: number,
): Promise<void>[] {
  const { write, erase } = resolvedBeatWrites(instructions.writes);
  const replaced = new Set(write.map(([target]) => target));
  const erased = new Set(erase);
  return [
    ...Object.entries(instructions.text ?? {})
      .filter(([target]) => !replaced.has(target) && !erased.has(target))
      .map(([target, events]) =>
        ui.text.change(
          "line write",
          target,
          events,
          instant,
          time,
          instant ? 0 : (instructions.extended?.[target] ?? 0),
        ),
      ),
    ...write.map(([target, events]) =>
      ui.text.change("line write", target, events, instant, time, 0),
    ),
  ];
}

export class VisualNovelPresenter implements Presenter {
  protected _game: Game;

  protected _instructions: Instructions;

  protected _options: PresentOptions;

  protected _transientLayers: string[];

  protected _finished = false;

  constructor(game: Game, instructions: Instructions, options: PresentOptions) {
    this._game = game;
    this._instructions = instructions;
    this._options = options;
    this._transientLayers = game.module.ui.getTransientTargets();
  }

  present(time?: number): void {
    this._finished = false;
    const game = this._game;
    const presentation = game.module.ui.beginPresentation();
    const composed = game.module.ui.beginCompose("beat", this._options.beat);
    game.module.ui.composeSource(this._instructions.source);
    const written = this.writeUI(time);
    if (composed) {
      void game.module.ui.endCompose(time != null ? { time } : {});
    }
    this.redeliverAfterLayouts(presentation, written, time);
  }

  finish(): void {
    this._finished = true;
    if (this._instructions?.auto || this._game.shownEnding) {
      return;
    }
    if (this._options.textOnly) {
      this._game.module.ui.setWaitingIndicator("continuemark", "show", false, true);
      return;
    }
    this._game.module.ui.setWaitingIndicator(
      "continuemark",
      this._options.instant ? "settled" : "show",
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

    const layoutsFirst = stage && !textOnly && changesTextLayout(game, instructions);
    if (layoutsFirst) {
      applyLayoutDirectives(game, instructions, instant);
    }

    const resolvedWrites = resolvedBeatWrites(instructions.writes);
    const writeTargets = resolvedWrites.write.map(([target]) => target);
    const eraseTargets = resolvedWrites.erase;

    const writesOnly =
      Boolean(instructions.writes) &&
      !instructions.text &&
      !instructions.choices &&
      !instructions.image &&
      !instructions.audio &&
      !instructions.timed &&
      !instructions.pause;

    if ((!extended || instructions.text) && !writesOnly) {
      const textWritten = Object.keys(instructions.text ?? {});
      const written = [...textWritten, ...writeTargets];
      const writtenEvents = (target: string) =>
        resolvedWrites.write.find(([name]) => name === target)?.[1] ??
        instructions.text?.[target];
      game.module.ui.text.change(
        "line clear",
        transientLayers.filter(
          (target) => !written.includes(target) || !holdsWords(writtenEvents(target)),
        ),
      );
      game.module.ui.text.change("line replace", textWritten);
    }
    if (writeTargets.length > 0) {
      game.module.ui.text.change("line replace", writeTargets);
    }
    if (eraseTargets.length > 0) {
      game.module.ui.text.change("text erase", eraseTargets);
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

    if (autoAdvance || game.shownEnding) {
      game.module.ui.setWaitingIndicator("continuemark", "hidden");
    } else if (this._options.textOnly) {
      return;
    } else {
      game.module.ui.setWaitingIndicator(
        "continuemark",
        instant ? "settled" : "initial",
      );
    }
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
      ...Object.keys(this._instructions.writes ?? {}),
      ...(this._instructions.choices ?? []),
    ];
  }

  protected textElementIds(): string[][] {
    const ui = this._game.module.ui;
    return this.textTargets().map((target) => ui.textElements(target).map((el) => el.id));
  }

  protected redeliverAfterLayouts(
    presentation: number,
    written: string[][],
    time?: number,
  ): void {
    const game = this._game;
    const ui = game.module.ui;
    if (
      (!presentsText(this._instructions) && !this._instructions.writes) ||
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
      const arrivals = this.textTargets().flatMap((target, index) => {
        const before = written[index] ?? [];
        const added = ui
          .textElements(target)
          .filter((el) => !before.includes(el.id) && ui.isSlotElement(el));
        return added.length > 0 ? [{ target, added }] : [];
      });
      if (!ui.isCurrentPresentation(presentation) || arrivals.length === 0) {
        return;
      }
      const composed = ui.beginCompose("beat", this._options.beat);
      if (composed) {
        ui.joinBeat();
      }
      this.writeIndicator(Boolean(this._options.instant || this._finished));
      this.bindChoices();
      for (const { target, added } of arrivals) {
        void ui.text.restoreOnto(target, added);
      }
      ui.reveal();
      ui.refreshLayouts();
      if (composed) {
        void ui.endCompose(time != null ? { time } : {});
      }
    });
  }
}
