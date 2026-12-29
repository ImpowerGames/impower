import type { SkipResult } from "../types/RunHistory";
import type { InterpreterModule } from "../../modules/interpreter/classes/InterpreterModule";
import type { ProgramView } from "../program/ProgramView";
import type { BeatPresenter } from "./BeatPresenter";
import type { RunHistoryController } from "./RunHistoryController";
import type { MadeChoice, RunReporter } from "./RunReporter";
import type { StoryRunner } from "./StoryRunner";

export interface AdvanceHost {
  readonly interpreter: Pick<InterpreterModule, "plainText">;
  continue(): void;
  checkpoint(): void;
  forkRun(): void;
  rollForward(): void;
  setSkipping(skipping: boolean): void;
  finishShown(): void;
  readonly passesShown: boolean;
  readonly stopped: boolean;
}

const SKIP_LIMIT = 100;

export interface AdvanceParts {
  readonly view: ProgramView;
  readonly runner: Pick<StoryRunner, "choose" | "menuShowing">;
  readonly beats: Pick<BeatPresenter, "ending" | "finishRun">;
  readonly history: Pick<RunHistoryController,
    "forgetShownChoices" | "history" | "run" | "skipForwardRefusal"
  >;
  readonly reporter: Pick<
    RunReporter,
    "autoAdvancedToContinue" | "chosePathToContinue" | "clickedToContinue"
  >;
}

export class PlayerAdvance {
  protected readonly _parts: AdvanceParts;

  protected readonly _host: AdvanceHost;

  constructor(parts: AdvanceParts, host: AdvanceHost) {
    this._parts = parts;
    this._host = host;
  }

  autoAdvanced(): void {
    const { beats, history, reporter } = this._parts;
    if (beats.ending || history.run.behindLatest) {
      return;
    }
    reporter.autoAdvancedToContinue();
    this._host.continue();
  }

  clicked(): void {
    this.click(() => this._host.continue());
  }

  clickedToFinishRun(): void {
    this.click(() =>
      this._parts.beats.finishRun(() => this._host.continue()),
    );
  }

  protected click(advance: () => void): void {
    const { beats, history, reporter } = this._parts;
    if (beats.ending) {
      return;
    }
    if (history.run.behindLatest) {
      this._host.rollForward();
      return;
    }
    reporter.clickedToContinue();
    advance();
  }

  skip(): SkipResult {
    const { history, reporter } = this._parts;
    const host = this._host;
    const reason = history.skipForwardRefusal;
    if (reason) {
      return { moved: false, reason, history: history.history };
    }
    host.setSkipping(true);
    try {
      host.finishShown();
      reporter.clickedToContinue();
      host.continue();
      for (let i = 0; i < SKIP_LIMIT && host.passesShown; i += 1) {
        reporter.autoAdvancedToContinue();
        host.continue();
      }
    } finally {
      host.setSkipping(false);
    }
    return {
      moved: true,
      skipped: true,
      stopped: host.stopped,
      history: history.history,
    };
  }

  chose(index: number): void {
    const { view, runner, beats, history, reporter } = this._parts;
    if (beats.ending) {
      return;
    }
    const menu = runner.menuShowing();
    if (!Number.isInteger(index) || index < 0 || index >= menu.length) {
      throw new Error("choice out of range");
    }
    const beat = history.run.current;
    let made: MadeChoice | null = null;
    if (beat?.shown.choices?.length) {
      made = {
        checkpoint: beat.checkpoint,
        text: this._host.interpreter
          .plainText(menu[index]?.parts ?? [])
          .trim(),
      };
      if (history.run.behindLatest) {
        if (beat.chosen === index) {
          this._host.rollForward();
          return;
        }
        this._host.forkRun();
      }
      beat.chosen = index;
    }
    const picked = menu[index]?.address;
    const option = picked === undefined ? null : view.documentLocationOf(picked);
    history.forgetShownChoices();
    runner.choose(menu, index);
    this._host.checkpoint();
    reporter.chosePathToContinue(option, made);
    this._host.continue();
  }
}
