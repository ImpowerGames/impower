import { SKIPPED_AUDIO_CHANNELS } from "../constants/SKIPPED_AUDIO_CHANNELS";
import type { Ending as StoryEnding, Vm } from "@impower/sparkdown/src/vm";
import type { Coordinator } from "../classes/Coordinator";
import type { StartingDisplayMode } from "../classes/messages/SetStartingDisplayModeMessage";
import { TEXTSTREAM_LAYOUT } from "../../modules/ui/navigation/openLayouts";
import { isOnLineAfter, isScreenLine } from "../classes/presenters/screenLine";
import {
  gathersAhead,
  linesGathered,
  markRun,
} from "../classes/presenters/streamRuns";
import {
  closeMenuAtEnd,
  closingAutos,
  initialLayouts,
  openInitialLayouts,
  type GameStage,
} from "../classes/presenters/textLayouts";
import type { GameSaveStore } from "../saves/GameSaveStore";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameEnding } from "../types/GameEnding";
import type { HeldStop } from "../types/HeldStop";
import type { AudioInstruction } from "../types/Instruction";
import type { Instructions } from "../types/Instructions";
import type { StoppedBeat } from "../types/StoppedBeat";
import { drawsSettled } from "../utils/drawsSettled";
import { ownList } from "../utils/ownEntry";
import { storyRuns } from "../utils/storyRuns";
import type { RunHistoryController } from "./RunHistoryController";

export type PresentedBeat = Pick<
  Coordinator<any>,
  | "carryOn"
  | "imageRecordsBefore"
  | "presented"
  | "shouldContinue"
  | "styleImageRecordsAfter"
>;

export type BeatOptions = NonNullable<
  ConstructorParameters<typeof Coordinator<any>>[2]
>;

export interface BeatHost {
  readonly stage: GameStage;
  readonly coordinator: PresentedBeat | null;
  readonly running: boolean;
  readonly simulating: boolean;
  readonly replaying: boolean;
  readonly holdingFlush: boolean;
  readonly reachedTarget: boolean;
  readonly endedAs: StoryEnding | null;
  readonly shownOnScreen: Instructions | undefined;
  readonly shownEnding: GameEnding | null;
  readonly history: Pick<RunHistoryController, "recordBeat" | "run">;
  readonly saves: Pick<
    GameSaveStore,
    | "errorEnding"
    | "forgetResumedBeat"
    | "resumeImageRecords"
    | "resumeRequeued"
    | "resumeStyleImageRecords"
    | "takeResumeRequeued"
    | "writeSceneSave"
  >;
  present(instructions: Instructions, options?: BeatOptions): PresentedBeat;
  dropCoordinator(): void;
  noteShown(instructions: Instructions): void;
  hold(instructions: Instructions | null): void;
  holdStop(reason: HeldStop["reason"]): void;
  announceStop(): void;
  endingLocation(): DocumentLocation | null;
  checkpoint(): void;
  pause(): void;
  sendTogether(work: () => void): void;
  notifyAwaitingInteraction(choices: boolean): void;
  notifyFinished(ending: GameEnding): void;
}

const CARRY_LIMIT = 100;

const hasChoices = (instructions: Instructions): boolean =>
  (instructions.choices?.length ?? 0) > 0;

const writesPictures = ({ image }: Instructions): boolean =>
  Object.values(image ?? {}).some((events) => events.length > 0);

export const awaitsInteraction = (
  instructions: Instructions,
  presented: Pick<PresentedBeat, "shouldContinue">,
): boolean =>
  !presented.shouldContinue() &&
  (!(instructions.load || instructions.cutscene) || hasChoices(instructions));

export class BeatPresenter {
  protected readonly _vm: Pick<Vm, "end" | "standing">;

  protected readonly _host: BeatHost;

  protected _ending: GameEnding | null = null;
  get ending(): GameEnding | null {
    return this._ending;
  }

  protected _errorEnding: {
    message: string;
    location: DocumentLocation;
  } | null = null;
  get errorEnding() {
    return this._errorEnding;
  }

  protected _startingDisplayMode: StartingDisplayMode = "textbox";
  get startingDisplayMode(): StartingDisplayMode {
    return this._startingDisplayMode;
  }

  firstBeatStill = false;

  protected _finishingRun: {
    audio: Record<string, AudioInstruction[]>;
  } | null = null;

  protected _carrying = false;

  protected _simulatedScreenLine: Instructions | null = null;

  constructor(
    vm: Pick<Vm, "end" | "standing">,
    host: BeatHost,
    startingDisplayMode?: StartingDisplayMode,
  ) {
    this._vm = vm;
    this._host = host;
    this._startingDisplayMode = startingDisplayMode ?? "textbox";
  }

  protected get ui() {
    return this._host.stage.module.ui;
  }

  protected get interpreter() {
    return this._host.stage.module.interpreter;
  }

  forgetEnding(): void {
    this._ending = null;
    this._errorEnding = null;
  }

  readsAhead(): boolean {
    return gathersAhead(
      this._host.stage,
      this._vm.standing().status,
      this._host.simulating,
      this._host.saves.resumeRequeued,
    );
  }

  linesGathered(): number {
    return linesGathered(this._host.stage);
  }

  noteClears(): void {
    this.ui.noteQueued(this.interpreter.queuedBeats);
  }

  simulationCarriesScreenLine(): boolean {
    return this._host.simulating && isScreenLine(this.interpreter.queuedBeats);
  }

  joinScreenLine(
    screenLine: Instructions,
    beat: Instructions | undefined,
  ): Instructions | undefined {
    return isOnLineAfter(screenLine, beat)
      ? this.interpreter.joinLayoutBefore(beat, screenLine)
      : undefined;
  }

  placeSimulatedScreenLine(screenLine: Instructions): void {
    const interpreter = this.interpreter;
    const joined = this._host.reachedTarget
      ? this.joinScreenLine(screenLine, interpreter.queuedBeats[0])
      : undefined;
    if (joined) {
      this.ui.followReplay(screenLine.layout);
      interpreter.flush();
      interpreter.requeue(joined);
      return;
    }
    interpreter.requeue(screenLine);
    this._simulatedScreenLine = screenLine;
  }

  showSimulatedScreenLine(): void {
    const screenLine = this._simulatedScreenLine;
    this._simulatedScreenLine = null;
    if (screenLine && this.interpreter.nextBeat === screenLine) {
      this.playNext();
    }
  }

  playNext(): void {
    this.showBeat(this.flushBeat() ?? null, "playing");
  }

  protected flushBeat(): Instructions | undefined {
    const interpreter = this.interpreter;
    const beat = this.ui.scopes.due(interpreter.flush());
    const counted = this._host.saves.takeResumeRequeued();
    return (
      beat &&
      markRun(this._host.stage, beat, interpreter.queuedBeats, counted)
    );
  }

  showQueued(): boolean {
    const instructions = this.flushBeat();
    if (this._host.holdingFlush) {
      this._host.hold(instructions ?? null);
      return true;
    }
    if (this._finishingRun && instructions) {
      return this.finishRunWith(instructions, this._finishingRun.audio);
    }
    this.showBeat(instructions ?? null, "playing");
    if (this._host.simulating) {
      return !storyRuns(this._vm.standing().status);
    }
    if (!this._host.coordinator) {
      this.ui.reveal();
    }
    return true;
  }

  protected finishRunWith(
    instructions: Instructions,
    audio: Record<string, AudioInstruction[]>,
  ): boolean {
    if (!instructions.auto || instructions.gatherEnds) {
      this.ui.streams.holdEachLine();
      this.showBeat(instructions, "whole");
      return true;
    }
    for (const [channel, events] of Object.entries(instructions.audio ?? {})) {
      if (!SKIPPED_AUDIO_CHANNELS.has(channel)) {
        ownList(audio, channel).push(...events);
      }
    }
    const pass = () => this.showBeat(instructions, "settled", true);
    if (this.interpreter.queuedBeats.some(writesPictures)) {
      this.ui.passLine(pass);
    } else {
      pass();
    }
    return false;
  }

  finishRun(play: () => void): void {
    this._finishingRun = { audio: {} };
    this._host.sendTogether(() => {
      this.ui.streams.holdOnce();
      try {
        play();
      } finally {
        this._finishingRun = null;
        this.ui.streams.holdEachLine();
      }
    });
  }

  passStoppedBeat(): void {
    const next = this.interpreter.nextBeat!;
    this.ui.scopes.due(this.interpreter.flush());
    this.showBeat(next, "settled", true);
    this._host.pause();
  }

  protected showBeat(
    instructions: Instructions | null,
    drawing: "settled" | "held" | "playing" | "whole",
    passing = false,
  ): void {
    const host = this._host;
    const ending = this.storyEnding(instructions);
    if (instructions) {
      host.dropCoordinator();
      const presented = host.present(instructions, {
        settled: drawing === "settled" ? "presented" : undefined,
        held: drawing === "held",
        still: this.firstBeatStill,
        imageRecordsBefore: host.saves.resumeImageRecords,
        styleImageRecordsAfter: host.saves.resumeStyleImageRecords,
        ...(drawing === "whole"
          ? { whole: true, audio: this._finishingRun?.audio ?? {} }
          : {}),
      });
      this.firstBeatStill = false;
      host.saves.forgetResumedBeat();
      host.noteShown(instructions);
      if (
        !passing &&
        !ending &&
        !instructions.auto &&
        awaitsInteraction(instructions, presented) &&
        !host.simulating
      ) {
        host.notifyAwaitingInteraction(hasChoices(instructions));
      }
    }
    if (instructions || !host.simulating) {
      host.checkpoint();
    }
    if (instructions && this.recordsRun()) {
      host.history.recordBeat(instructions);
    }
    if (instructions && !host.simulating) {
      host.saves.writeSceneSave();
    }
    if (ending) {
      this.endStory(ending);
    }
  }

  recordsRun(): boolean {
    const { running, simulating, replaying } = this._host;
    return running && !simulating && !replaying;
  }

  presentsAtStop(): boolean {
    const host = this._host;
    return (
      host.running &&
      !host.simulating &&
      !host.holdingFlush &&
      !host.history.run.behindLatest &&
      this.interpreter.hasQueuedBeats
    );
  }

  stopAt(reason: HeldStop["reason"]): StoppedBeat {
    this._host.announceStop();
    this._host.holdStop(reason);
    if (!this.presentsAtStop()) {
      return "none";
    }
    const beat = this.ui.scopes.due(this.interpreter.flush())!;
    const settled = drawsSettled(beat);
    this.showBeat(beat, settled ? "settled" : "held");
    this._host.pause();
    return settled ? "shown" : "held";
  }

  carryOn(): void {
    if (
      this._carrying ||
      this._finishingRun ||
      this._host.simulating ||
      this._host.replaying ||
      this._host.stage.context.system.previewing
    ) {
      return;
    }
    this._carrying = true;
    try {
      let carried = 0;
      while (carried < CARRY_LIMIT && this._host.coordinator?.carryOn()) {
        carried += 1;
      }
    } finally {
      this._carrying = false;
    }
  }

  protected storyEnding(
    instructions: Instructions | null,
  ): StoryEnding | null {
    if (
      this._ending ||
      this._host.simulating ||
      !this._host.running ||
      storyRuns(this._vm.standing().status)
    ) {
      return null;
    }
    if (this._errorEnding) {
      return "error";
    }
    return instructions ? null : (this._host.endedAs ?? "out");
  }

  noteError(
    message: string,
    location: DocumentLocation,
    stepping: boolean,
  ): void {
    if (
      !this._host.running ||
      this._host.simulating ||
      this._ending ||
      this._errorEnding
    ) {
      return;
    }
    this._errorEnding = { message, location };
    if (this._vm.standing().status === "ready") {
      this._vm.end();
    }
    if (!stepping) {
      this.endStory("error");
    }
  }

  endOnError(): void {
    if (
      this._errorEnding &&
      !this._ending &&
      this._host.running &&
      !this._host.simulating
    ) {
      this.endStory("error");
    }
  }

  endResumedEnding(): void {
    const saved = this._host.endedAs;
    if (saved && !this._ending && this._host.running) {
      this.endStory(saved);
    }
  }

  showEndingOnPage(kind: StoryEnding | null): void {
    const stage = this._host.stage;
    if (
      kind &&
      !this.ui.initialLayoutsOpened &&
      initialLayouts(stage).includes(TEXTSTREAM_LAYOUT)
    ) {
      openInitialLayouts(stage, true);
    }
    this.ui.page.end(kind);
  }

  protected endStory(kind: StoryEnding): void {
    const error =
      kind === "error"
        ? (this._errorEnding ?? this._host.saves.errorEnding)
        : null;
    this._ending = {
      kind,
      location: error?.location ?? this._host.endingLocation(),
      ...(error ? { error } : {}),
    };
    this._host.announceStop();
    this.ui.setWaitingIndicator("continuemark", "hidden", true);
    closeMenuAtEnd(
      this._host.stage,
      this.ui.still || Boolean(this._host.stage.context.system.skipping),
    );
    this.ui.streams.end();
    this.showEndingOnPage(kind);
    if (kind === "fin") {
      this.ui.openEnding();
    }
    this._host.notifyFinished(this._ending);
  }

  setStartingDisplayMode(mode: StartingDisplayMode): boolean {
    if (mode === this._startingDisplayMode) {
      return false;
    }
    this._startingDisplayMode = mode;
    const host = this._host;
    const shown = host.shownOnScreen;
    const replaced = host.coordinator;
    if (
      this.showStartingDisplayMode() &&
      shown &&
      replaced &&
      !host.stage.context.system.previewing
    ) {
      const before = replaced.imageRecordsBefore;
      const kept = replaced.presented
        ? this.ui.styleImageRecords()
        : replaced.styleImageRecordsAfter;
      if (before && replaced.presented) {
        this.ui.restoreImageRecords(before);
      }
      host.dropCoordinator();
      host.present(shown, {
        settled: "restored",
        imageRecordsBefore: before,
        styleImageRecordsAfter: kept,
      });
    }
    const ending = host.shownEnding;
    if (ending) {
      this.showEndingOnPage(ending.kind);
    }
    return true;
  }

  showStartingDisplayMode(): boolean {
    const stage = this._host.stage;
    const ui = this.ui;
    const mode = this._startingDisplayMode;
    const shownMode = ui.displayMode;
    if (!ui.initialLayoutsOpened || shownMode === mode) {
      return false;
    }
    ui.displayMode = mode;
    const before = initialLayouts(stage, shownMode);
    const after = initialLayouts(stage, mode);
    const open = ui.openedLayoutsAfter([]);
    const closing = before.filter((name) => !after.includes(name) && open.includes(name));
    const opening = after.filter((name) => !before.includes(name) && !open.includes(name));
    if (closing.length === 0 && opening.length === 0) {
      return false;
    }
    ui.composeWait(
      ui.applyLayoutInstructions(
        [
          ...closing.map((name) => ({ control: "close" as const, name })),
          ...(opening.includes(TEXTSTREAM_LAYOUT) ? closingAutos(stage) : []),
          ...opening.map((name) => ({ control: "open" as const, name })),
        ],
        true,
      ),
    );
    return true;
  }
}
