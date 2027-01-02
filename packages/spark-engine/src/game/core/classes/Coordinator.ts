import { SKIPPED_AUDIO_CHANNELS } from "../constants/SKIPPED_AUDIO_CHANNELS";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ImageRecords, StyleImageRecords } from "../../modules/ui/classes/UIModule";
import type { Event } from "../types/Event";
import type { AudioInstruction } from "../types/Instruction";
import type { Instructions } from "../types/Instructions";
import { drawsSettled, playsSound } from "../utils/drawsSettled";
import { isAdvanceKey } from "../utils/isAdvanceKey";
import { pageKey } from "../utils/pageKey";
import { BEAT_LEAD_MS } from "../utils/sharedClock";

const CARRIED_AUDIO_WAIT_MS = 1000;
import { Clock } from "./Clock";
import type { Game } from "./Game";
import { WordsPaint } from "./WordsPaint";
import { EventMessage } from "./messages/EventMessage";
import {
  InteractiveFictionPresenter,
  textstreamOpenAfter,
} from "./presenters/InteractiveFictionPresenter";
import type { PresentOptions, Presenter } from "./presenters/Presenter";
import {
  layoutEvents,
  openInitialLayouts,
  presentsText,
  routeLine,
  showsText,
  textLayoutOpenAfter,
} from "./presenters/textLayouts";
import { advancesInStream, streamRun } from "./presenters/streamRuns";
import { VisualNovelPresenter } from "./presenters/VisualNovelPresenter";

export { writeBeatText } from "./presenters/VisualNovelPresenter";

interface PresenterKind {
  presents(game: Game, instructions: Instructions): boolean;
  create(game: Game, instructions: Instructions, options: PresentOptions): Presenter;
}

const PRESENTERS: readonly PresenterKind[] = [
  {
    presents: (game, instructions) =>
      !presentsText(instructions) || textLayoutOpenAfter(game, instructions),
    create: (game, instructions, options) =>
      new VisualNovelPresenter(game, instructions, options),
  },
  {
    presents: textstreamOpenAfter,
    create: (game, instructions, options) =>
      new InteractiveFictionPresenter(game, instructions, options),
  },
];

interface DisplayOptions {
  instant?: boolean;
  preview?: boolean;
  presented?: boolean;
  skipped?: boolean;
  textOnly?: boolean;
  endsTransitions?: boolean;
}

const CHOICE_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const NEXT_KEYS = ["ArrowDown", "ArrowRight"];

const PREVIOUS_KEYS = ["ArrowUp", "ArrowLeft"];

const endsAtOnce = (instructions: Instructions): boolean =>
  Boolean(instructions.onward) && !instructions.end && !instructions.wordsAfter;

const changesOnlyStage = (instructions: Instructions): boolean => {
  const { text, writes, audio, choices, load, cutscene, hold, waits, pause, end, wordsAfter } = instructions;
  return ![text, writes, audio, choices?.length, load, cutscene, hold, waits, pause, end, wordsAfter].some(Boolean);
};

const startElapsedMS = (instructions: Instructions, waitMS: number, latencyMS: number): number =>
  endsAtOnce(instructions) && waitMS < BEAT_LEAD_MS + 1 ? 0 : -(waitMS + latencyMS);

const finishesPlay = (params: Event): boolean => {
  if (params.type === "pointerdown") {
    return params.button === 0;
  }
  return params.type === "keydown" && isAdvanceKey(params);
};

export class Coordinator<G extends Game> {
  protected _game: G;

  protected _instructions: Instructions;

  protected _startedExecution = false;

  protected _finishedExecution = false;

  protected _interacted = false;

  protected _cutscenePlaying = false;

  protected _timeTypedMS = -1;

  protected _elapsedMS = 0;

  protected _onTick?: (deltaMS: number) => void;

  protected _recheckReadiness?: () => void;

  protected _startBeat?: () => void;

  protected _still = false;

  protected _imageRecordsBefore?: ImageRecords;
  get imageRecordsBefore(): ImageRecords | undefined {
    return this._imageRecordsBefore;
  }

  protected _styleImageRecordsAfter?: StyleImageRecords;
  get styleImageRecordsAfter(): StyleImageRecords | undefined {
    return this._styleImageRecordsAfter;
  }

  protected _restored = false;

  protected _presented = false;
  get presented(): boolean {
    return this._presented;
  }

  protected _beatStartedMS: number | null = 0;

  protected _presenters: Presenter[] = [];

  protected _displayed = false;

  protected _lineWritten = false;

  protected _routed = false;

  protected _chosen = false;

  protected _focused: number | null = null;

  protected _plays = false;

  protected _played?: () => void;

  protected _wordsPaint?: WordsPaint;

  protected _motionEnded?: boolean;

  protected _playId?: number;

  protected _reportsShown = false;

  protected _reportedFinished = false;

  protected _whole = false;

  protected _joinsRun = false;

  protected _carriedAudio?: Record<string, AudioInstruction[]>;

  protected _executes = false;

  protected _shownWhole = false;

  protected _startsOnResume = false;

  protected _finishingBeforeStart = false;

  protected _audioTriggerIds: number[] = [];

  protected _beatNumber: number;

  constructor(
    game: G,
    instructions: Instructions,
    options?: {
      settled?: "restored" | "presented";
      played?: () => void;
      playId?: number;
      held?: boolean;
      still?: boolean;
      imageRecordsBefore?: ImageRecords;
      styleImageRecordsAfter?: StyleImageRecords;
      whole?: boolean;
      audio?: Record<string, AudioInstruction[]>;
    },
  ) {
    this._game = game;
    this._beatNumber = game.module.ui.startBeat();
    this._still = Boolean(options?.still);
    this._imageRecordsBefore = options?.imageRecordsBefore;
    this._styleImageRecordsAfter = options?.styleImageRecordsAfter;
    this._whole = Boolean(options?.whole);
    this._playId = options?.playId;
    this._carriedAudio = options?.audio;
    this._instructions = instructions;
    this._joinsRun =
      this._whole &&
      drawsSettled(instructions) &&
      !playsSound(this._carriedAudio);
    this._reportsShown =
      !game.context.system.previewing &&
      !game.context.system.simulating &&
      !game.replaying;
    if (this._reportsShown) {
      game.shownBeat(false);
    }
    if (options?.settled) {
      this.onSettle(options.settled === "restored");
    } else if (game.context.system.previewing && options?.played) {
      this.onPlay(options.played);
    } else if (game.context.system.previewing) {
      this.onPreview();
    } else if (options?.held) {
      this.onHold();
    } else if (game.context.system.skipping) {
      this.onSkip();
    } else {
      this.onExecute();
    }
  }

  endTurn(): void {
    this._game.module.audio.endTurn(this._audioTriggerIds);
  }

  release(): void {
    this._game.module.audio.releaseTriggers(this._audioTriggerIds);
    this._audioTriggerIds = [];
  }

  get playing(): boolean {
    return this._played != null;
  }

  onPreview() {
    this.display({ instant: true, preview: true });
  }

  onPlay(played: () => void) {
    this._plays = true;
    this._played = played;
    this._game.module.ui.setBeatPlaying(true);
    this._onTick = this.display({ preview: true });
    this._onTick?.(0);
  }

  settle(endsTransitions = true): void {
    const played = this._played;
    if (!played) {
      return;
    }
    this._played = undefined;
    this._onTick = undefined;
    this._game.module.ui.setBeatPlaying(false);
    this.display({ instant: true, preview: true, endsTransitions });
    played();
  }

  onSettle(restored: boolean) {
    this._displayed = restored;
    this._restored = restored;
    this.display({ instant: true, presented: !restored });
    this._startedExecution = true;
    this._onTick = () => {};
  }

  onHold() {
    this._onTick = this.display();
  }

  onSkip() {
    this.display({ instant: true, skipped: true });
    this._startedExecution = true;
    this._onTick = () => {};
  }

  onExecute() {
    this._executes = true;
    this._onTick = this.display();
    this._onTick?.(0);
  }

  recheckReadiness() {
    if (this._onTick) {
      this._recheckReadiness?.();
    }
  }

  onUpdate(time: Clock) {
    if (this._startsOnResume) {
      this._startsOnResume = false;
      this._startBeat?.();
      this.stopLineAudio(false);
    }
    if (this._onTick) {
      this._onTick(time.deltaMS);
      this._elapsedMS += time.deltaMS;
    }
    if (this._plays) {
      if (this._finishedExecution && this._motionEnded === undefined) {
        this._motionEnded = false;
        void this._game.module.ui.motionEnded().then(() => {
          this._motionEnded = true;
        });
      }
      if (this._motionEnded) {
        this.settle(false);
      }
      return;
    }
    const advance = this.shouldContinue();
    if (advance === 1) {
      this._game.autoAdvancedToContinue();
    } else if (advance === 2) {
      this._game.clickedToContinue();
    } else if (advance === 3) {
      this._game.clickedToFinishRun();
    }
  }

  onMessage(msg: RequestMessage | NotificationMessage) {
    if (this._plays) {
      if (EventMessage.type.isNotification(msg) && finishesPlay(msg.params)) {
        this.settle();
      }
      return;
    }
    if (EventMessage.type.isNotification(msg)) {
      const params = msg.params;
      if (params.type === "pointerdown") {
        if (params.button === 0) {
          this.interact();
        }
      } else if (params.type === "keydown") {
        if (this.handleChoiceKey(params)) {
          return;
        }
        if (isAdvanceKey(params)) {
          this.interact();
        }
      }
    }
  }

  protected handleChoiceKey(
    params: Parameters<typeof isAdvanceKey>[0],
  ): boolean {
    const count = this._instructions.choices?.length ?? 0;
    if (count === 0 || params.altKey || params.ctrlKey || params.metaKey) {
      return false;
    }
    const key = params.key;
    const number = CHOICE_KEYS.indexOf(key);
    const step = NEXT_KEYS.includes(key)
      ? 1
      : PREVIOUS_KEYS.includes(key)
        ? -1
        : 0;
    if (!this._lineWritten) {
      return number >= 0 || step !== 0;
    }
    if (number >= 0) {
      if (number < count && !params.repeat) {
        this.choose(number);
      }
      return true;
    }
    if (step !== 0) {
      const from = this._focused ?? (step > 0 ? -1 : count);
      this.focusChoice((from + step + count) % count);
      return true;
    }
    if (this._focused !== null && isAdvanceKey(params)) {
      this.choose(this._focused);
      return true;
    }
    return false;
  }

  protected focusChoice(index: number | null): void {
    this._focused = index;
    for (const presenter of this._presenters) {
      presenter.focus?.(index);
    }
  }

  protected choose(index: number): void {
    const game = this._game;
    const count = this._instructions.choices?.length ?? 0;
    if (
      this._plays ||
      game.ending ||
      this._chosen ||
      index < 0 ||
      index >= count
    ) {
      return;
    }
    this._chosen = true;
    if (this._focused !== null) {
      this.focusChoice(null);
    }
    for (const presenter of this._presenters) {
      presenter.chose?.(index);
    }
    game.chosePathToContinue(index);
  }

  protected presenters(options: Omit<PresentOptions, "stage">): Presenter[] {
    const game = this._game;
    const instructions = this._instructions;
    return PRESENTERS.filter((kind) => kind.presents(game, instructions)).map((kind, index) =>
      kind.create(game, instructions, { ...options, stage: index === 0 }),
    );
  }

  protected interact(): void {
    if (this._instructions.cutscene && !this._finishedExecution) {
      if (this._cutscenePlaying) {
        this._game.module.ui.skipCutscene();
      }
      return;
    }
    this._interacted = true;
    this._wordsPaint?.clicked();
  }

  shouldContinue(): number {
    if (this._game.ending) {
      return 0;
    }
    const step = this.nextStep();
    return step === 1 && this._game.module.ui.turning ? 0 : step;
  }

  protected nextStep(): number {
    const game = this._game;
    const instructions = this._instructions;
    const skipping = Boolean(game.context.system.skipping);
    const waitingForChoice =
      instructions.choices && instructions.choices.length > 0;
    if (this._whole && this._startedExecution) {
      this._whole = false;
      this.showWhole();
    }
    if (this._interacted && (this._finishedExecution || waitingForChoice) && game.module.ui.turning) {
      this.showWhole();
      if (waitingForChoice) {
        this._interacted = false;
        return 0;
      }
    }
    if (
      instructions.auto &&
      !instructions.gatherEnds &&
      this._interacted &&
      !waitingForChoice &&
      (!instructions.onward ||
        advancesInStream(game, instructions, game.module.interpreter.queuedBeats))
    ) {
      if (!this._startedExecution) {
        this._finishingBeforeStart = true;
        return 0;
      }
      this._interacted = false;
      if (!this._finishedExecution) {
        this.showWhole();
      }
      return 3;
    }
    if (this._beatStartedMS == null) {
      if (!this._interacted || waitingForChoice) {
        return 0;
      }
      this._interacted = false;
      this.showWhole();
    }
    if (!waitingForChoice && this.endHold()) {
      return 0;
    }
    if (instructions.hold) {
      return this.continueOnInteraction(waitingForChoice);
    }
    if ((instructions.load || instructions.cutscene) && !waitingForChoice) {
      return this._finishedExecution ? 1 : 0;
    }
    if (this._finishedExecution && this._timeTypedMS < 0) {
      this._timeTypedMS = this._elapsedMS;
    }
    if (!instructions.text && !waitingForChoice && !instructions.audio) {
      return skipping || this.lasted() ? 1 : 0;
    }
    const timeMSSinceTyped = this._elapsedMS - this._timeTypedMS;
    if (instructions.auto) {
      const autoAdvanceDelay = skipping
        ? 0
        : (instructions.pause ??
          game.context.preferences?.["flow"]?.["auto_advance_delay"]);
      if (
        !waitingForChoice &&
        this._finishedExecution &&
        timeMSSinceTyped / 1000 >= autoAdvanceDelay
      ) {
        return 1;
      }
    }
    return this.continueOnInteraction(waitingForChoice);
  }

  protected endHold(): boolean {
    if (!this._interacted || !this._startedExecution || this._finishedExecution || !this._game.module.ui.holding) {
      return false;
    }
    this._interacted = false;
    this._beatStartedMS = Math.min(this._beatStartedMS ?? 0, this._elapsedMS);
    this.showWhole();
    return true;
  }

  protected lasted(): boolean {
    const totalDurationMS = (this._instructions.end ?? 0) * 1000;
    return this._elapsedMS - (this._beatStartedMS ?? 0) >= totalDurationMS && !this._game.module.ui.holding;
  }

  carryOn(): boolean {
    if (
      !this._executes ||
      !this._instructions.onward ||
      !this._finishedExecution ||
      this.shouldContinue() !== 1
    ) {
      return false;
    }
    this._game.autoAdvancedToContinue();
    return true;
  }

  protected joinsPassing(): boolean {
    const { load, cutscene } = this._instructions;
    return this._executes && !load && !cutscene;
  }

  protected passes(): boolean {
    return (
      this._executes &&
      !this._whole &&
      !this._carriedAudio &&
      changesOnlyStage(this._instructions)
    );
  }

  protected passOn(): void {
    const { ui } = this._game.module;
    if (!ui.passing) {
      return;
    }
    let moved = false;
    if (!this._game.paused && this._game.presents(this)) {
      this._onTick?.(0);
      moved = this.shouldContinue() === 1;
      if (moved) {
        this._game.autoAdvancedToContinue();
      }
    }
    if (ui.endPassing()) {
      this.passedAlone(moved);
    }
  }

  protected joinLines(joins: boolean): void {
    if (this._game.module.ui.joinPassing(joins)) {
      this.passedAlone(true);
    }
  }

  protected passedAlone(moved: boolean): void {
    const { assets } = this._game.module;
    assets.onBeatDisplayed();
    if (moved) {
      assets.onBeatSettled();
    }
  }

  protected whenSent(work: () => void): void {
    const { ui } = this._game.module;
    ui.afterCompose(() => {
      if (!ui.passing) {
        work();
      }
    });
  }

  protected continueOnInteraction(waitingForChoice: boolean | undefined): number {
    if (this._interacted) {
      this._interacted = false;
      if (this._finishedExecution && !waitingForChoice) {
        this._finishedExecution = false;
        return 2;
      }
      if (this._startedExecution && !waitingForChoice) {
        this.showWhole();
      }
    }
    return 0;
  }

  protected showWhole(): void {
    this._shownWhole = true;
    this._wordsPaint = undefined;
    this._startBeat?.();
    this.display({ instant: true, textOnly: true });
    this.finishExecution();
  }

  protected joinRun(assetTriggerId: number | null): true {
    if (assetTriggerId != null) {
      this._game.module.assets.trigger(assetTriggerId);
    }
    this._whole = false;
    this._shownWhole = true;
    this._startedExecution = true;
    this._onTick = () => {};
    this.display({ instant: true, presented: true });
    return true;
  }

  finishAtOnce(): void {
    const ui = this._game.module.ui;
    if (this._cutscenePlaying) {
      this._cutscenePlaying = false;
      ui.skipCutscene();
      this.finishExecution();
    } else if (!this._finishedExecution && !this._startedExecution) {
      this.display({ instant: true });
    } else if (!this._finishedExecution || ui.turning) {
      this.showWhole();
    }
    ui.setMotion(false);
  }

  finishBeforeStep(): void {
    const { load, cutscene } = this._instructions;
    if (!this._executes || this._shownWhole || load || cutscene) {
      return;
    }
    if (this._startedExecution) {
      this._startsOnResume = this._beatStartedMS === null;
      this.showWhole();
    } else if (drawsSettled(this._instructions)) {
      this._shownWhole = true;
      this._startedExecution = true;
      this._onTick = () => {};
      this.display({ instant: true, presented: true });
    } else {
      this.joinLines(false);
    }
  }

  protected finishExecution(): void {
    if (!this._finishedExecution) {
      const game = this._game;
      this.whenSent(() => game.module.assets.onBeatSettled());
    }
    this._finishedExecution = true;
    if (this._reportsShown && !this._reportedFinished) {
      this._reportedFinished = true;
      this._game.shownBeat(true);
    }
  }

  protected stopLineAudio(oneShots: boolean | undefined): void {
    const audio = this._game.module.audio;
    if (oneShots) {
      audio.stopChannel("sound");
      audio.stopChannel("voice");
    }
    audio.stopChannel("typewriter");
  }

  protected paintsWords(): boolean {
    const { onward } = this._instructions;
    return Boolean(this._game.context.system.composeBeats) && !onward && showsText(this._instructions);
  }

  protected wordsOver(deltaMS: number): boolean {
    if (this._timeTypedMS < 0) {
      this._timeTypedMS = this._elapsedMS + deltaMS;
    }
    return this._wordsPaint?.finishes() ?? true;
  }

  protected loadAtOnce(options: DisplayOptions | undefined): void {
    const load = this._instructions.load;
    if (
      load &&
      options?.instant &&
      (options.preview || options.skipped) &&
      !this._game.context.system.simulating
    ) {
      this._game.module.assets.runLoad(load);
    }
  }

  protected passAudio(audio: ReadonlyMap<string, AudioInstruction[]>): void {
    const module = this._game.module.audio;
    const passed = [...audio].flatMap(([channel, events]) =>
      SKIPPED_AUDIO_CHANNELS.has(channel)
        ? []
        : [module.schedule(channel, events)],
    );
    this._audioTriggerIds.push(...passed);
    module.awaitStart(passed);
    module.endTurn(passed);
  }

  protected display(options?: DisplayOptions): ((deltaMS: number) => void) | undefined {
    this._recheckReadiness = undefined;
    const game = this._game;

    const instant = options?.instant;
    const previewing = options?.preview;
    const settles = options?.presented || options?.skipped;

    this.joinLines(!instant && this.joinsPassing());
    game.module.ui.setMotion(
      !instant && !this._still,
      this._still,
      options?.endsTransitions ?? true,
    );

    openInitialLayouts(
      game,
      Boolean(instant) || Boolean(game.context.system.simulating),
    );

    if (!this._routed) {
      this._routed = true;
      game.module.ui.premountOpened(layoutEvents(this._instructions));
      this._instructions = game.module.ui.clears.show(this._instructions, routeLine(game, this._instructions));
    }
    const instructions = this._instructions;

    if (!this._displayed) {
      const { page, streams, casts } = game.module.ui;
      [page, streams, casts].forEach((records) => records.shown(pageKey(instructions)));
      game.module.assets.countShownLine(instructions);
    }
    const presenters = this.presenters({
      beat: this._beatNumber,
      instant,
      preview: previewing,
      textOnly: options?.textOnly,
      choose: (index) => this.choose(index),
    });
    this._displayed = true;
    this._presenters = presenters;
    for (const presenter of presenters) {
      presenter.record?.();
    }
    game.module.ui.streams.record(
      instructions,
      streamRun(game, [instructions, ...game.module.interpreter.queuedBeats]),
    );
    game.module.ui.casts.record(instructions);
    const presenter = {
      present: (time?: number) => {
        this._lineWritten = true;
        game.module.ui.takeImageRecordsBeforeWrite();
        if (!options?.textOnly) {
          const events = layoutEvents(instructions);
          if (events.length > 0) {
            game.module.ui.forgetClosedLayouts(events, this._restored);
          }
        }
        game.module.ui.line(instructions);
        for (const p of presenters) {
          p.present(time);
        }
        const written = game.module.ui.takeImageRecordsBeforeWrite();
        if (written) {
          this._imageRecordsBefore ??= written;
          this._presented = true;
          const kept = this._styleImageRecordsAfter;
          this._styleImageRecordsAfter = undefined;
          if (kept) {
            game.module.ui.keepStyleImageRecords(game.module.ui.withStyleReports(kept));
            game.module.ui.untrackStyleReports();
          }
        }
      },
      finish: () => {
        game.module.ui.streams.typed();
        for (const p of presenters) {
          p.finish();
        }
      },
    };

    const extended = Boolean(instructions.extended);
    const silent = previewing && !instant && !game.previewAudio;

    if (!silent) {
      this.stopLineAudio((!instant || settles) && !extended);
    }

    const ownAudio = new Map(Object.entries(instructions.audio ?? {}));
    const carriedAudio = new Map(Object.entries(this._carriedAudio ?? {}));
    const audioTriggerIds =
      instant || silent || this._joinsRun
        ? []
        : Array.from(
            new Set([...ownAudio.keys(), ...carriedAudio.keys()]),
            (target) => {
              const carried = carriedAudio.get(target);
              const own = ownAudio.get(target) ?? [];
              return carried
                ? game.module.audio.scheduleWithCarried(target, carried, own)
                : game.module.audio.schedule(target, own);
            },
          );
    this._audioTriggerIds.push(...audioTriggerIds);
    if (!this._startsOnResume) {
      game.module.audio.awaitStart(audioTriggerIds);
    }
    if (options?.skipped) {
      this.passAudio(ownAudio);
    }

    const assets = game.module.assets;
    const simulating = Boolean(game.context.system.simulating);
    const assetTriggerId =
      instant || simulating ? null : assets.prepareBeat(instructions, previewing);
    let loadTriggerId: number | null = null;
    let pendingLoad =
      instructions.load && !simulating && !instant ? instructions.load : null;
    this.loadAtOnce(options);
    const movie = instructions.cutscene?.[0];
    const cutscene = movie && this._playId != null
      ? { ...movie, playId: this._playId }
      : movie;
    let cutsceneTriggerId: number | null = null;

    const handleFinished = (): void => {
      presenter.finish();
      this.finishExecution();
    };

    if (instant || game.context.system.simulating) {
      if (cutscene && (previewing || simulating)) {
        game.module.ui.runCutscene(cutscene);
      }
      presenter.present();
      handleFinished();
      if ((previewing || settles) && !simulating) {
        game.module.ui.afterCompose(() => assets.onBeatDisplayed());
      }
      return;
    }

    this._wordsPaint = this.paintsWords() ? new WordsPaint(() => game.module.ui.wordsPainted()) : undefined;
    let elapsedMS = 0;
    let carriedWaitedMS = 0;
    let carriedWaitEnded = carriedAudio.size === 0;
    const carriedWaitOver = () => {
      if (!carriedWaitEnded) {
        const audio = game.module.audio;
        carriedWaitEnded =
          carriedWaitedMS >= CARRIED_AUDIO_WAIT_MS ||
          audioTriggerIds.every((n) => audio.carriedLoadsSettled(n)) ||
          audioTriggerIds.some((n) => audio.carriedLoadFailed(n));
        if (carriedWaitEnded) {
          audio.endCarriedWait(audioTriggerIds);
        }
      }
      return carriedWaitEnded;
    };
    let ready = false;
    let started = false;
    let readyBetweenTicksAt: number | null = null;
    let finished = false;
    let beatTime: number | undefined;
    const totalDurationMS = (instructions.end ?? 0) * 1000;
    const start = (time?: number, sound = true) => {
      if (started || this._startsOnResume) {
        return;
      }
      started = true;
      const now = game.context.system.now();
      const at = time ?? now + BEAT_LEAD_MS;
      this._beatStartedMS = time === beatTime ? 0 : this._elapsedMS + Math.max(0, at - now - BEAT_LEAD_MS);
      if (sound) {
        game.module.audio.triggerAll(audioTriggerIds, at);
      }
      game.module.audio.endTurn(audioTriggerIds);
      elapsedMS = startElapsedMS(instructions, at - now, game.module.audio.outputLatency * 1000);
    };
    const becomeReady = (): boolean => {
      if (pendingLoad) {
        loadTriggerId = assets.runLoad(pendingLoad);
        pendingLoad = null;
      }
      const audioLoaded = audioTriggerIds
        .map((n) => game.module.audio.isReady(n))
        .every(Boolean);
      const carriedWaitDone = carriedWaitOver();
      const audioReady =
        this._finishingBeforeStart || (audioLoaded && carriedWaitDone);
      const assetsReady =
        assetTriggerId == null || assets.isReady(assetTriggerId);
      const loadReady = loadTriggerId == null || assets.isReady(loadTriggerId);
      if (!audioReady || !assetsReady || !loadReady) {
        return false;
      }
      ready = true;
      if (this._joinsRun) {
        return this.joinRun(assetTriggerId);
      }
      this._startedExecution = true;
      const time = game.context.system.now() + BEAT_LEAD_MS;
      beatTime = time;
      const beat = game.module.ui.beginBeat(time, this._beatNumber, instructions.wordsAfter, !showsText(instructions), this.passes());
      if (assetTriggerId != null) {
        assets.trigger(assetTriggerId);
      }
      if (loadTriggerId != null) {
        assets.trigger(loadTriggerId);
      }
      if (cutscene) {
        cutsceneTriggerId = game.module.ui.runCutscene(cutscene);
        this._cutscenePlaying = true;
      }
      presenter.present(time);
      game.module.ui.closeBeat();
      if (beat) {
        this._beatStartedMS = null;
        this._startBeat = () => start();
        void beat.then((at) => {
          start(at ?? undefined, at !== null);
          this.passOn();
        });
      } else {
        start(game.module.ui.wordsTime(time));
      }
      this.whenSent(() => assets.onBeatDisplayed());
      return true;
    };
    this._recheckReadiness = () => {
      if (!ready && becomeReady() && started) {
        readyBetweenTicksAt = game.context.system.now();
      }
    };
    const handleTick = (deltaMS: number): void => {
      if (!ready) {
        carriedWaitedMS += deltaMS;
        becomeReady();
      } else if (started && !finished) {
        const sinceReady =
          readyBetweenTicksAt == null
            ? deltaMS
            : Math.min(
                deltaMS,
                Math.max(0, game.context.system.now() - readyBetweenTicksAt) *
                  (game.clock?.speed ?? 1),
              );
        readyBetweenTicksAt = null;
        elapsedMS += sinceReady;
      }
      if (ready && !finished) {
        if (
          cutsceneTriggerId != null &&
          game.module.ui.isReady(cutsceneTriggerId)
        ) {
          game.module.ui.trigger(cutsceneTriggerId);
          cutsceneTriggerId = null;
          this._cutscenePlaying = false;
        }
        if (started) {
          this._wordsPaint?.approach(totalDurationMS - elapsedMS);
        }
        const over = started && elapsedMS >= totalDurationMS && cutsceneTriggerId == null && !game.module.ui.holding;
        if (over && this.wordsOver(deltaMS)) {
          finished = true;
          handleFinished();
        }
      }
    };
    return handleTick;
  }
}
