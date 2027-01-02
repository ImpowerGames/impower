import type {
  ProgramAddress,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { RoutePlan } from "@impower/sparkdown/src/route";
import type { Clock } from "../classes/Clock";
import type { SendMessage } from "../classes/Connection";
import type { Coordinator } from "../classes/Coordinator";
import type { GameExecutedParams } from "../classes/messages/GameExecutedMessage";
import {
  closeMenuAtEnd,
  type GameStage,
} from "../classes/presenters/textLayouts";
import {
  awaitsInteraction,
  type BeatOptions,
} from "../execution/BeatPresenter";
import type { RunReporter } from "../execution/RunReporter";
import type { ProgramView } from "../program/ProgramView";
import type { RoutePlanner } from "../route/RoutePlanner";
import type { GameEnding } from "../types/GameEnding";
import type { Instructions } from "../types/Instructions";
import type { ShownBeatDescription } from "../types/ShownBeatDescription";
import { describeShownBeat } from "../utils/describeShownBeat";
import {
  noteRewrittenChunks,
  routeExtends,
  sameRouteToBeat,
  type RewrittenSince,
} from "../utils/routeToBeat";

export interface PreviewHost {
  readonly stage: GameStage;
  readonly running: boolean;
  readonly destroyed: boolean;
  readonly clock: Pick<Clock, "add" | "remove" | "start" | "stop"> | undefined;
  readonly reporter: Pick<
    RunReporter,
    | "awaitingInteraction"
    | "executed"
    | "executedParams"
    | "playedBeat"
    | "previewed"
  >;
  coordinator: Coordinator<any> | null;
  present(instructions: Instructions, options?: BeatOptions): Coordinator<any>;
  dropCoordinator(): void;
  enterPreviewing(): void;
  beginExecution(): void;
  forgetExecution(): void;
  observeScene(address: ProgramAddress): void;
  jumpTo(address: ProgramAddress): void;
  play(preserveExecutionInfo?: boolean): void;
  clearChoices(): void;
  noteShownChoices(instructions: Instructions): void;
  checkpoint(): void;
  replaceCheckpoint(): void;
  showEndingOnPage(kind: GameEnding["kind"] | null): void;
  previewShown(): void;
  update(time: Clock): void;
  reset(): void;
  connect(send: SendMessage): Promise<void>;
}

export interface PreviewSource {
  file: string;
  line: number;
  address?: ProgramAddress;
}

interface HeldBeat {
  instructions: Instructions | null;
}

interface BeatGate {
  settled: Promise<unknown>;
  release: () => void;
}

interface PendingPreview {
  address: ProgramAddress;
  generation: number;
  promise: Promise<ProgramAddress | null>;
  abandon: () => void;
  cancel: () => void;
  playId?: number;
}

interface BeatPlay {
  id: number;
  cutscene: boolean;
  coordinator: Coordinator<any>;
}

interface ChangesSince {
  program: SparkProgram;
  beat?: { uri: string; line: number };
  scene?: string | null;
  route?: RoutePlan;
  targetWrote?: boolean;
  targetVisits?: string;
  unrepeatable?: boolean;
  scenes: Set<string>;
  rewritten: RewrittenSince;
  unmeasured: boolean;
}

type PreviewPlanner = Pick<
  RoutePlanner,
  | "forgetRoute"
  | "routeOfProgram"
  | "routeTargetVisits"
  | "routeTargetWrote"
  | "routeUnrepeatable"
  | "simulation"
  | "startAddress"
>;

export class GamePreviewController {
  protected readonly _view: ProgramView;

  protected readonly _planner: PreviewPlanner;

  protected readonly _host: PreviewHost;

  protected _holdingFlush = false;
  get holdingFlush(): boolean {
    return this._holdingFlush;
  }

  protected _held: HeldBeat | null = null;

  protected _previewGeneration = 0;

  protected _pendingPreview: PendingPreview | null = null;

  protected _changesSince?: ChangesSince;

  protected _previewEnding: GameEnding | null = null;
  get previewEnding(): GameEnding | null {
    return this._previewEnding;
  }
  set previewEnding(ending: GameEnding | null | undefined) {
    this._previewEnding = ending ?? null;
  }

  protected _previewFrom?: PreviewSource;
  get previewFrom(): PreviewSource | undefined {
    return this._previewFrom;
  }

  protected _previewAddress?: ProgramAddress;
  get previewAddress(): ProgramAddress | undefined {
    return this._previewAddress;
  }

  protected _previewedAddress?: ProgramAddress;
  get previewedAddress(): ProgramAddress | undefined {
    return this._previewedAddress;
  }

  protected _beatPlay: BeatPlay | null = null;
  get playingBeat(): boolean {
    return this._beatPlay != null;
  }

  get playingBeatCutscene(): boolean {
    return this._beatPlay?.cutscene === true;
  }

  protected readonly _tickBeatPlay = (time: Clock) => this._host.update(time);

  protected _previewAudio = false;
  get previewAudio(): boolean {
    return this._previewAudio;
  }

  protected _previewShowsBeat = false;
  get previewShowsBeat(): boolean {
    return this._previewShowsBeat;
  }

  protected _previewShownDescription: ShownBeatDescription | null = null;
  get previewShownDescription(): ShownBeatDescription | null {
    return this._previewShownDescription;
  }

  constructor(view: ProgramView, planner: PreviewPlanner, host: PreviewHost) {
    this._view = view;
    this._planner = planner;
    this._host = host;
  }

  protected get module() {
    return this._host.stage.module;
  }

  protected get system() {
    return this._host.stage.context.system;
  }

  plays(coordinator: Coordinator<any>): boolean {
    return this._beatPlay?.coordinator === coordinator;
  }

  hold(instructions: Instructions | null): void {
    this._held = { instructions };
  }

  forgetPreviewed(): void {
    this._previewedAddress = undefined;
  }

  async preview(
    file: string,
    line: number,
    runFrom?: ProgramAddress,
    address?: ProgramAddress,
    options?: { playId?: number },
  ): Promise<ProgramAddress | null> {
    if (this._host.running) {
      return null;
    }
    const playId = options?.playId;
    const previewAddress =
      address ?? this._view.locator.addressAt(file, line, { beat: "last" });
    if (previewAddress == null) {
      this.showNoBeat();
      return null;
    }
    if (this._previewedAddress === previewAddress && playId == null) {
      return this.keepPreviewed(previewAddress);
    }
    this.cancelPreview();
    this._previewFrom =
      address === undefined ? { file, line } : { file, line, address };
    this._previewAddress = previewAddress;
    this._host.beginExecution();
    this._host.enterPreviewing();
    this.system.previewing = previewAddress;
    this._previewedAddress = previewAddress;
    const generation = ++this._previewGeneration;
    const held = this.runHeld(previewAddress, runFrom ?? previewAddress);
    const executed = this._host.reporter.executedParams();
    this._previewShowsBeat = held?.instructions != null;
    this._previewShownDescription =
      held?.instructions != null ? describeShownBeat(held.instructions) : null;
    const gate = this.module.assets.gatePreviewBeat(
      held?.instructions ?? null,
      playId != null,
    );
    this._host.clearChoices();
    if (!held) {
      this.module.audio.settlePreview();
      this.finishPreview(previewAddress, executed);
      return previewAddress;
    }
    if (!gate) {
      this.displayHeld(held.instructions, playId);
      this.finishPreview(previewAddress, executed);
      return previewAddress;
    }
    let cancel = () => {};
    const cancelled = new Promise<void>((resolve) => {
      cancel = resolve;
    });
    const waiting = this.displayWhenResident(
      previewAddress,
      generation,
      held.instructions,
      executed,
      gate,
      cancelled,
    );
    this._pendingPreview = {
      address: previewAddress,
      generation,
      promise: waiting,
      abandon: gate.abandon,
      cancel,
      playId,
    };
    return waiting;
  }

  protected showNoBeat(): void {
    this._previewShowsBeat = false;
    this._previewShownDescription = null;
    this.cancelPreview();
    this.module.assets.releaseAbandonedGates();
    this.module.ui.reveal();
  }

  protected keepPreviewed(
    previewAddress: ProgramAddress,
  ): Promise<ProgramAddress | null> | ProgramAddress {
    this.settleBeatPlay();
    if (this._pendingPreview) {
      this._pendingPreview.playId = undefined;
    } else if (this._previewAudio) {
      this.module.audio.restartPending();
    }
    return this._pendingPreview?.promise ?? previewAddress;
  }

  protected runHeld(
    previewAddress: ProgramAddress,
    runFrom: ProgramAddress,
  ): HeldBeat | null {
    this._holdingFlush = true;
    let held: HeldBeat | null = null;
    try {
      this._host.observeScene(previewAddress);
      this.runPreview(runFrom);
    } finally {
      this._holdingFlush = false;
      held = this._held;
      this._held = null;
      this._host.dropCoordinator();
    }
    return held;
  }

  protected runPreview(runFrom: ProgramAddress): void {
    if (this._planner.simulation === "success") {
      this._host.play(true);
      return;
    }
    this.module.ui.forgetCleared();
    this.module.interpreter.clearQueuedBeats();
    this._planner.startAddress = runFrom;
    this._host.jumpTo(runFrom);
    this._host.play();
  }

  async previewNothing(
    send: SendMessage,
    superseded: () => boolean,
  ): Promise<boolean> {
    if (this._previewAudio) {
      this.module.audio.silence();
    }
    this._host.reset();
    this._host.forgetExecution();
    this._planner.forgetRoute();
    this._previewFrom = undefined;
    this._previewAddress = undefined;
    this._previewEnding = null;
    this._host.enterPreviewing();
    this.markPreviewing();
    this._previewShowsBeat = false;
    this._previewShownDescription = null;
    await this._host.connect(send);
    if (superseded()) {
      return false;
    }
    const ui = this.module.ui;
    ui.setWaitingIndicator("continuemark", "hidden", true);
    ui.reveal();
    ui.sweepReconcile();
    this._host.reporter.executed();
    return true;
  }

  markPreviewing(previewAddress?: ProgramAddress): void {
    this.system.previewing = previewAddress != null ? previewAddress : true;
  }

  protected async displayWhenResident(
    previewAddress: ProgramAddress,
    generation: number,
    instructions: Instructions | null,
    executed: GameExecutedParams,
    gate: BeatGate,
    cancelled: Promise<void>,
  ): Promise<ProgramAddress | null> {
    try {
      await Promise.race([gate.settled, cancelled]);
      if (generation !== this._previewGeneration || this._host.destroyed) {
        return null;
      }
      const pending = this._pendingPreview;
      this.displayHeld(
        instructions,
        pending?.generation === generation ? pending.playId : undefined,
      );
    } finally {
      this.forgetPendingPreview(generation);
      this.module.ui.afterCompose(() => gate.release());
    }
    this.finishPreview(previewAddress, executed);
    return previewAddress;
  }

  protected showPreviewEnding(ending: GameEnding | null): void {
    this._host.showEndingOnPage(ending?.kind ?? null);
    if (!ending) {
      return;
    }
    const ui = this.module.ui;
    ui.setWaitingIndicator("continuemark", "hidden", true);
    closeMenuAtEnd(this._host.stage, true);
    ui.streams.end();
    if (ending.kind === "fin") {
      ui.openEnding();
    }
  }

  protected forgetPendingPreview(generation: number): void {
    if (this._pendingPreview?.generation === generation) {
      this._pendingPreview = null;
    }
  }

  protected finishPreview(
    previewAddress: ProgramAddress,
    executed: GameExecutedParams,
  ): void {
    const host = this._host;
    this.showPreviewEnding(this._beatPlay ? null : this._previewEnding);
    host.reporter.executed(executed);
    if (!this._beatPlay) {
      host.previewShown();
    }
    host.coordinator = this._beatPlay?.coordinator ?? null;
    host.reporter.previewed(previewAddress);
    if (this._beatPlay && host.clock) {
      host.clock.add(this._tickBeatPlay);
      host.clock.start();
    }
  }

  cancelPreview(): void {
    this._previewGeneration += 1;
    this._previewedAddress = undefined;
    this.stopBeatPlay();
    const pending = this._pendingPreview;
    if (pending) {
      this._pendingPreview = null;
      pending.abandon();
      pending.cancel();
    }
  }

  setPreviewAudio(enabled: boolean): void {
    if (this._previewAudio === enabled) {
      return;
    }
    this._previewAudio = enabled;
    if (!this.system.previewing || this._host.running) {
      return;
    }
    this.settleBeatPlay();
    this.module.assets.onPreviewAudioChanged();
    if (!enabled) {
      this.module.audio.silence();
      return;
    }
    this.module.audio.forgetHeard();
    this.module.audio.settlePreview();
  }

  protected beatPlayed(): void {
    this._host.replaceCheckpoint();
    this.showPreviewEnding(this._previewEnding);
    this.stopBeatPlay();
  }

  protected settleBeatPlay(): void {
    this._beatPlay?.coordinator.settle();
  }

  stopBeatPlay(): void {
    const play = this._beatPlay;
    if (!play) {
      return;
    }
    const host = this._host;
    this._beatPlay = null;
    this.module.ui.setBeatPlaying(false);
    if (host.coordinator === play.coordinator) {
      host.coordinator = null;
    }
    play.coordinator.release();
    host.previewShown();
    if (host.clock && !host.running) {
      host.clock.remove(this._tickBeatPlay);
      host.clock.stop();
    }
    host.reporter.playedBeat(play.id);
  }

  protected displayHeld(
    instructions: Instructions | null,
    playId?: number,
  ): void {
    const host = this._host;
    const audio = this.module.audio;
    let cutscene = false;
    if (playId != null) {
      audio.settlePreview();
      if (instructions) {
        cutscene = this.module.ui.holdForPlay(instructions);
      }
    }
    host.dropCoordinator();
    if (instructions) {
      const presented = host.present(
        instructions,
        playId != null
          ? { playId, played: () => this.beatPlayed() }
          : undefined,
      );
      if (playId != null) {
        this._beatPlay = { id: playId, cutscene, coordinator: presented };
      }
      host.noteShownChoices(instructions);
      if (awaitsInteraction(instructions, presented)) {
        host.reporter.awaitingInteraction(
          (instructions.choices?.length ?? 0) > 0,
        );
      }
    }
    if (playId == null || !this._previewAudio) {
      audio.recordBeat(instructions?.audio);
    }
    if (playId == null) {
      audio.settlePreview();
    }
    host.checkpoint();
    if (!host.coordinator) {
      this.module.ui.reveal();
    }
  }

  beginChangesSince(): void {
    const previewing = this.system.previewing;
    const beat = typeof previewing === "number" ? previewing : undefined;
    this._changesSince = {
      program: this._view.program,
      beat: beat !== undefined ? this.beatStart(beat) : undefined,
      scene: beat !== undefined ? this._view.sceneOf(beat) : undefined,
      route: this._planner.routeOfProgram(),
      targetWrote: this._planner.routeTargetWrote,
      targetVisits: this._planner.routeTargetVisits,
      unrepeatable: this._planner.routeUnrepeatable,
      scenes: new Set(),
      rewritten: new Map(),
      unmeasured: false,
    };
  }

  protected beatStart(
    address: ProgramAddress,
  ): { uri: string; line: number } | undefined {
    const at = this._view.locationOf(address);
    return at ? { uri: at.uri, line: at.startLine } : undefined;
  }

  noteChangedFlows(
    before: SparkProgram | undefined,
    program: SparkProgram,
  ): void {
    const since = this._changesSince;
    if (!since) {
      return;
    }
    const changes = program.changes;
    const chunks = changes?.chunks;
    if (
      !before ||
      !chunks ||
      changes.since === undefined ||
      changes.since !== before.changes?.id ||
      !program.chunks ||
      !before.chunks
    ) {
      since.unmeasured = true;
      return;
    }
    const sceneIn = (root: ProgramRoot, id: number) => {
      const at = root.position(id);
      return at ? (root.sceneOf(at.sequence) ?? "") : "";
    };
    for (const id of chunks.emitted) {
      since.scenes.add(sceneIn(program.chunks, id));
    }
    for (const id of chunks.dropped) {
      since.scenes.add(sceneIn(before.chunks, id));
    }
    const displayed = since.program.chunks;
    noteRewrittenChunks(
      since.rewritten,
      chunks.rewritten,
      (id) => displayed?.position(id) !== undefined,
    );
  }

  beatOnlyRefusal(cursor: ProgramAddress | null | undefined): string | null {
    const ui = this.module.ui;
    const refused = ui.beatOnlyRefusal();
    if (refused) {
      return refused;
    }
    const since = this._changesSince;
    const beat = cursor != null ? this.beatStart(cursor) : undefined;
    const route = this._planner.routeOfProgram();
    if (
      !since ||
      since.program !== ui.standing?.program ||
      !beat ||
      !since.beat ||
      since.beat.uri !== beat.uri ||
      since.beat.line !== beat.line ||
      !since.route ||
      !route ||
      !sameRouteToBeat(since.route, route, since.rewritten)
    ) {
      return "checkpoint";
    }
    if (
      !this.replaysWithoutWrites(since) ||
      since.targetVisits === undefined ||
      since.targetVisits !== this._planner.routeTargetVisits
    ) {
      return "checkpoint";
    }
    return this.editRefusal(since, cursor);
  }

  protected replaysWithoutWrites(since: ChangesSince): boolean {
    return (
      since.unrepeatable === false &&
      this._planner.routeUnrepeatable === false &&
      since.targetWrote === false &&
      this._planner.routeTargetWrote === false
    );
  }

  protected editRefusal(
    since: ChangesSince,
    cursor: ProgramAddress | null | undefined,
  ): string | null {
    const cursorScene = this._view.sceneOf(cursor) ?? "";
    if (
      since.unmeasured ||
      [...since.scenes].some((scene) => scene !== cursorScene)
    ) {
      return "flows";
    }
    const before = this._view.sceneProgram;
    if (!before || this._view.didSceneMapChange(before, cursor)) {
      return "scenes";
    }
    return null;
  }

  standsForMoveTo(cursor: ProgramAddress | null | undefined): boolean {
    const since = this._changesSince;
    const ui = this.module.ui;
    return (
      since !== undefined &&
      ui.standing?.program === since.program &&
      since.beat !== undefined &&
      cursor != null &&
      since.scene === this._view.sceneOf(cursor) &&
      (since.program === this._view.program ||
        this.editExtendsRoute(since, cursor)) &&
      ui.standsForLoadedState()
    );
  }

  protected editExtendsRoute(
    since: ChangesSince,
    cursor: ProgramAddress,
  ): boolean {
    const route = this._planner.routeOfProgram();
    return (
      since.route !== undefined &&
      route !== undefined &&
      routeExtends(since.route, route, since.rewritten) &&
      this.replaysWithoutWrites(since) &&
      this.editRefusal(since, cursor) === null
    );
  }
}
