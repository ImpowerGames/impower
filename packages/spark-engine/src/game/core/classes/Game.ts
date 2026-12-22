import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseError } from "@impower/jsonrpc/src/common/types/ResponseError";
import {
  type ProgramAddress,
  type ProgramLocator,
} from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  STORY_VM_BACKEND,
  type ProgramVmBackend,
} from "@impower/sparkdown/src/program/ProgramVmBackend";
import type {
  CallRecord,
  Diagnostic,
  Host,
  Vm,
} from "@impower/sparkdown/src/vm";
import {
  type LevelZeroStore,
  type PinnedOptions,
  type RoutePin,
  type RoutePlan,
  type SimulationError,
} from "@impower/sparkdown/src/route";
import {
  type StartSetting,
  type StartingValueListing,
  type StartingValueSet,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import type { SaveValues } from "@impower/sparkdown/src/program/saveValueSet";
import { uuid } from "@impower/sparkdown/src/compiler/syntax";
import { DEFAULT_MODULES } from "../../modules/DEFAULT_MODULES";
import { BreakpointRegistry } from "../debug/BreakpointRegistry";
import { DebugInspector, type DebugHost } from "../debug/DebugInspector";
import { BeatPresenter, type BeatHost } from "../execution/BeatPresenter";
import {
  RunHistoryController,
  type RollHost,
} from "../execution/RunHistoryController";
import { SceneObserver, type SceneHost } from "../execution/SceneObserver";
import {
  StoryRunner,
  type RunnerHost,
  type Traversal,
} from "../execution/StoryRunner";
import { ProgramView, documentLocationIn } from "../program/ProgramView";
import {
  routeMenus,
  runMeetings,
  runMenus,
} from "../route/PreviewRoutePresenter";
import type { KeptRoute } from "../route/keptRoute";
import type { RouteBudget } from "../route/planGameRoute";
import {
  RoutePlanner,
  type ExpectedStep,
  type PlannerHost,
  type RouteCheckpointMark,
} from "../route/RoutePlanner";
import { GameSaveStore, type SaveHost } from "../saves/GameSaveStore";
import { SaveValueEditor } from "../saves/SaveValueEditor";
import { ErrorType } from "../enums/ErrorType";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameEnding } from "../types/GameEnding";
import type {
  PreviewRoute,
  RunMeeting,
  RunMenu,
  ScriptSource,
} from "../types/PreviewRoute";
import type { ShownBeatDescription } from "../types/ShownBeatDescription";
import { describeShownBeat } from "../utils/describeShownBeat";
import type { ExecutedLines } from "../types/ExecutedLines";
import type { GameConfiguration } from "../types/GameConfiguration";
import type { GameContext } from "../types/GameContext";
import type { GameState } from "../types/GameState";
import type { InstanceMap } from "../types/InstanceMap";
import type { Instructions } from "../types/Instructions";
import type { RouteResumption } from "../types/RouteResumption";
import type {
  GameHistory,
  RollResult,
  RollTarget,
} from "../types/RunHistory";
import type { GameSave, SaveListed, SaveSource } from "../types/GameSave";
import type { HeldStop } from "../types/HeldStop";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { StackFrame } from "../types/StackFrame";
import type { SystemConfiguration } from "../types/SystemConfiguration";
import type { Thread } from "../types/Thread";
import type { Variable, VariablePresentationHint } from "../types/Variable";
import { lineRanges } from "../utils/executedLineRanges";
import {
  noteRewrittenChunks,
  routeExtends,
  sameRouteToBeat,
  type RewrittenSince,
} from "../utils/routeToBeat";
import type { CheckpointHost, StoredCheckpoint } from "./CheckpointStore";
import { Clock } from "./Clock";
import { Connection } from "./Connection";
import { Coordinator } from "./Coordinator";
import type { StartingDisplayMode } from "./messages/SetStartingDisplayModeMessage";
import { closeMenuAtEnd, keptThroughMenu } from "./presenters/textLayouts";
import { GameAutoAdvancedToContinueMessage } from "./messages/GameAutoAdvancedToContinueMessage";
import { GameAwaitingInteractionMessage } from "./messages/GameAwaitingInteractionMessage";
import { GameChosePathToContinueMessage } from "./messages/GameChosePathToContinueMessage";
import { GameClickedToContinueMessage } from "./messages/GameClickedToContinueMessage";
import { GameEncounteredRuntimeErrorMessage } from "./messages/GameEncounteredRuntimeError";
import {
  GameExecutedMessage,
  type GameExecutedParams,
  type SimulationFailure,
} from "./messages/GameExecutedMessage";
import { GameExitedThreadMessage } from "./messages/GameExitedThreadMessage";
import { GameFinishedMessage } from "./messages/GameFinishedMessage";
import { GameHitBreakpointMessage } from "./messages/GameHitBreakpointMessage";
import { GamePlayedBeatMessage } from "./messages/GamePlayedBeatMessage";
import { GamePreviewedMessage } from "./messages/GamePreviewedMessage";
import { GameStartedMessage } from "./messages/GameStartedMessage";
import { GameStartedThreadMessage } from "./messages/GameStartedThreadMessage";
import { GameShownBeatMessage } from "./messages/GameShownBeatMessage";
import { GameSteppedMessage } from "./messages/GameSteppedMessage";
import { Module } from "./Module";
import { RuntimeState } from "./RuntimeState";

export type DefaultModuleConstructors = typeof DEFAULT_MODULES;

export type GameModules = InstanceMap<DefaultModuleConstructors>;

export type M = { [name: string]: Module };

interface StoryCreation {
  saveHistory: number;
  rewindBeats: number;
  executionStepLimit?: number;
  startingDisplayMode?: StartingDisplayMode;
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

interface BeatPlay<G extends Game> {
  id: number;
  coordinator: Coordinator<G>;
}

export class Game<T extends M = {}> {
  protected _clock?: Clock;
  get clock() {
    return this._clock;
  }

  protected _context: GameContext = {} as GameContext;
  get context() {
    return this._context;
  }

  protected _stored: string[] = [];
  public get stored() {
    return this._stored;
  }

  protected _modules: Record<string, Module> = {};
  get module() {
    return this._modules as GameModules & T;
  }

  protected _moduleNames: string[];

  protected _connection: Connection;
  get connection() {
    return this._connection;
  }

  protected _vm!: Vm;

  protected readonly _vmBackend: ProgramVmBackend;

  protected _host!: Host;

  get vm(): Vm {
    return this._vm;
  }

  protected readonly _programView = new ProgramView();

  get scripts() {
    return this._programView.scripts;
  }

  protected _coordinator: Coordinator<typeof this> | null = null;

  protected dropCoordinator(): void {
    const dropped = this._coordinator;
    this._coordinator = null;
    if (dropped && dropped !== this._beatPlay?.coordinator) {
      dropped.release();
    }
  }

  protected _holdingFlush = false;

  protected _held: { instructions: Instructions | null } | null = null;

  protected _previewGeneration = 0;

  protected _pendingPreview: {
    address: ProgramAddress;
    generation: number;
    promise: Promise<ProgramAddress | null>;
    abandon: () => void;
    cancel: () => void;
    playId?: number;
  } | null = null;
  get executingAddress() {
    return this._runner.executingAddress;
  }

  protected readonly _scenes = new SceneObserver(
    this._programView,
    this.sceneHost(),
  );

  get locator(): ProgramLocator {
    return this._programView.locator;
  }
  get sceneTracker() {
    return this._scenes.tracker;
  }

  protected _beats!: BeatPresenter;

  protected _runner!: StoryRunner;

  protected _declarationsRun = 0;
  get declarationsRun() {
    return this._declarationsRun;
  }

  protected _declarationsCarried = false;

  protected _changesSince?: ChangesSince;

  protected _shownBeatOnScreen?: Instructions;

  protected _runtimeErrorsReported = 0;
  get runtimeErrorsReported() {
    return this._runtimeErrorsReported;
  }
  get runtimeState() {
    return this._runner.runtimeState;
  }

  protected _inspector!: DebugInspector;

  get stop(): HeldStop | null {
    return this._inspector.stopHeldAt(
      this._runHistory.run.moves,
      this._runner.positions.previous(),
    );
  }

  get awaitingResume(): boolean {
    return this.stop !== null;
  }
  get ending(): GameEnding | null {
    return this._beats.ending;
  }

  protected _previewEnding: GameEnding | null = null;
  get previewEnding(): GameEnding | null {
    return this._previewEnding;
  }
  set previewEnding(ending: GameEnding | null | undefined) {
    this._previewEnding = ending ?? null;
  }
  get shownEnding(): GameEnding | null {
    return (
      this.ending ?? (this._state === "running" ? null : this._previewEnding)
    );
  }
  get startFrom() {
    return this._planner.startFrom;
  }

  protected _previewFrom?: {
    file: string;
    line: number;
    address?: ProgramAddress;
  };
  get previewFrom() {
    return this._previewFrom;
  }

  protected _previewAddress?: ProgramAddress;
  get previewAddress() {
    return this._previewAddress;
  }

  protected _previewedAddress?: ProgramAddress;
  get previewedAddress() {
    return this._previewedAddress;
  }
  protected _planner!: RoutePlanner;

  get simulateFlow() {
    return this._planner.simulateFlow;
  }
  set simulateFlow(value) {
    this._planner.simulateFlow = value;
  }
  get startAddress() {
    return this._planner.startAddress;
  }

  protected _breakpoints!: BreakpointRegistry;
  get simulation() {
    return this._planner.simulation;
  }
  set simulation(value) {
    this._planner.simulation = value;
  }
  get replaying() {
    return this._planner.replaying;
  }

  get routeErrors(): SimulationError[] {
    return this._planner.routeErrors;
  }

  searchErrors(): SimulationError[] {
    return this._planner.searchErrors();
  }
  get simulationFailure() {
    return this._planner.simulationFailure;
  }
  set simulationFailure(value) {
    this._planner.simulationFailure = value;
  }

  reportsExecutedLines = true;

  protected _restarted = false;
  get restarted() {
    return this._restarted;
  }

  protected _state: GameState = "initial";
  get state() {
    return this._state;
  }

  get program(): SparkProgram {
    return this._programView.program;
  }

  get definesContextBuilds() {
    return this._programView.definesContextBuilds;
  }

  protected _destroyed = false;
  get destroyed() {
    return this._destroyed;
  }

  protected _settleDestroyed: () => void = () => {};

  protected _whenDestroyed = new Promise<void>((resolve) => {
    this._settleDestroyed = resolve;
  });

  protected _paused = false;
  get paused() {
    return this._paused;
  }

  protected _pausedAt?: number;

  protected _pausedFor = 0;
  get plannedRoute(): RoutePlan | null {
    return this._planner.plannedRoute;
  }
  get previewRoute(): PreviewRoute | undefined {
    return this._planner.previewRoute;
  }
  set previewRoute(value: PreviewRoute | undefined) {
    this._planner.previewRoute = value;
  }

  get routePins(): readonly RoutePin[] {
    return this._planner.routePins;
  }
  setRoutePins(pins: readonly RoutePin[]) {
    this._planner.routePins = pins;
  }

  get pinnedOptions(): PinnedOptions {
    return this._planner.pinnedOptions;
  }

  protected _saveValueEditor!: SaveValueEditor;
  get routeTargetShows() {
    return this._planner.routeTargetShows;
  }
  get routeTargetEnding(): GameEnding | null {
    return this._planner.routeTargetEnding;
  }

  protected _runHistory!: RunHistoryController<RouteCheckpointMark, KeptRoute>;
  get checkpoints() {
    return this._runHistory.checkpoints;
  }

  protected _saves!: GameSaveStore;

  protected get root(): ProgramRoot {
    return this._programView.root;
  }

  constructor(
    options: { program: SparkProgram } & GameConfiguration &
      SystemConfiguration & {
        modules?: {
          [name in keyof T]: abstract new (...args: any) => T[name];
        };
        vmBackend?: ProgramVmBackend;
      },
  ) {
    this._vmBackend = options.vmBackend ?? STORY_VM_BACKEND;
    this._host = this.storyHost(options.progress, options.log);
    this.installProgram(options.program, {
      saveHistory: options.saveHistory ?? 16,
      rewindBeats: options.rewindBeats ?? 128,
      executionStepLimit: options.executionStepLimit,
      startingDisplayMode: options.startingDisplayMode,
    });

    this._connection = new Connection({
      onReceive: (msg) => this.onReceive(msg),
    });

    this._restarted = options?.restarted ?? false;
    const modules = options?.modules;
    const previewing = options?.previewFrom ? true : undefined;
    this._state = previewing ? "previewing" : "initial";
    const startFrom = options?.previewFrom ??
      options?.startFrom ?? {
        file: options.program.uri,
        line: 0,
      };
    this.setStartFrom(startFrom, previewing ? "last" : "first");

    this._breakpoints.setLines(options?.breakpoints ?? []);
    this._saveValueEditor.setStartingValues(options?.startingValues ?? {});
    this._breakpoints.setFunctions(options?.functionBreakpoints ?? []);
    this._breakpoints.setData(options?.dataBreakpoints ?? []);

    this._runHistory = new RunHistoryController(
      this.checkpointHost(),
      this.rollHost(),
      {
        baseInterval: options?.checkpointBaseInterval,
        byteBudget: options?.checkpointByteBudget,
      },
    );

    this._saves = new GameSaveStore(
      this._vm,
      this._programView,
      this._breakpoints,
      this.checkpoints,
      this.saveHost(),
      { version: options?.version, savesSceneEntries: options?.savesSceneEntries },
    );

    this._context = {
      system: {
        previewing,
        transitions: true,
        checkpoint: () => this.checkpoint(),
        uuid: () => uuid(),
        supports: (module: string) => this.supports(module),
        now:
          options?.now ??
          (() => {
            return 0;
          }),
        setTimeout:
          options?.setTimeout ??
          (() => {
            throw new Error("setTimeout not configured");
          }),
        clearTimeout: options?.clearTimeout,
        log: options?.log,
        fetch: options?.fetch,
        resolve: options?.resolve,
        requestFrame: options?.requestFrame,
        composeBeats: options?.composeBeats,
      },
    };

    this.syncContextChannels();

    const allModules = {
      ...modules,
      ...DEFAULT_MODULES,
      ...modules,
    };
    const moduleNames = Object.keys(allModules);
    for (const key of moduleNames) {
      const name = key as keyof typeof allModules;
      const ctr = allModules[name];
      if (ctr) {
        this._modules[name] = new ctr(this);
      }
    }
    for (const key of moduleNames) {
      const name = key as keyof typeof allModules;
      const module = this._modules[name];
      if (module) {
        const moduleStored = module.getStored();
        if (moduleStored) {
          this._stored.push(...moduleStored);
        }
      }
    }
    this._moduleNames = moduleNames;

    for (const moduleName of this._moduleNames) {
      this._modules[moduleName]?.onInit();
    }

    const system = this._context.system;

    if (system.requestFrame) {
      this._clock = new Clock(
        {
          get currentTime() {
            return system.now() / 1000;
          },
        },
        (callback: () => void) => system.requestFrame?.(callback) ?? 0,
      );
    }
  }

  updateProgram(program: SparkProgram) {
    return this.installProgram(program);
  }

  protected installProgram(
    program: SparkProgram,
    created?: StoryCreation,
  ): SparkProgram {
    this.cancelPreview();
    this._runner?.discardOpenStoryLine();
    const before = this._programView.update(program);
    const chunks = this.root;
    let declared: readonly Diagnostic[] = [];
    if (created) {
      this.createStory(chunks, created);
    } else {
      const set = this._vmBackend.update(this._vm, chunks);
      declared = set.diagnostics;
      this._runner.forgetSeed();
      this._planner.loseTargetWatch();
      this._declarationsCarried = set.declarations === "carried";
      if (set.declarations === "rerun") {
        this._declarationsRun += 1;
      } else {
        this._saveValueEditor.carryListedStores(before);
      }
    }
    this._vm.trackChanges(program.sparkle?.views ? "on" : "off");
    this.noteChangedFlows(before, program);
    this._runner.useProgram(chunks);
    this.reportDiagnostics(declared);
    this._breakpoints.resolve();
    if (this._moduleNames && this._moduleNames.length > 0) {
      this.syncContextChannels();
      for (const moduleName of this._moduleNames) {
        this._modules[moduleName]?.onProgramUpdate();
      }
      this._previewedAddress = undefined;
    }
    return this.program;
  }

  protected createStory(
    chunks: ProgramRoot,
    created: StoryCreation,
  ): void {
    const { saveHistory, rewindBeats } = created;
    const { vm, diagnostics } = this._vmBackend.create(chunks, this._host, {
      saveHistory,
      rewindBeats,
      processEscapes: false,
      collapseWhitespace: false,
    });
    Game.refuseDeclared(diagnostics);
    this._vm = vm;
    this._saveValueEditor = new SaveValueEditor(
      this._programView,
      this._vm,
      this._host,
      saveHistory,
    );
    this._breakpoints = new BreakpointRegistry(this._programView, this._vm);
    this._inspector = new DebugInspector(
      this._vm,
      this._programView,
      this.debugHost(),
    );
    this._beats = new BeatPresenter(
      this._vm,
      this.beatHost(),
      created.startingDisplayMode,
    );
    this._runner = new StoryRunner(
      {
        vm: this._vm,
        view: this._programView,
        breakpoints: this._breakpoints,
        scenes: this._scenes,
        beats: this._beats,
      },
      this.runnerHost(),
      { stepLimit: created.executionStepLimit },
    );
    this._planner = new RoutePlanner(
      this._vm,
      this._programView,
      this._runner,
      this.plannerHost(),
    );
    this._declarationsRun += 1;
  }

  protected sceneHost(): SceneHost {
    const game = this;
    return {
      get observes() {
        return !game._destroyed && !game._planner.simulating;
      },
      get positions() {
        return game._runner.positions;
      },
      entered: ({ scene, previous, stack }) => {
        for (const k of this._moduleNames) {
          this._modules[k]?.onEnterScene(scene, previous, stack);
        }
        if (
          this._saves.savesSceneEntries &&
          this._state === "running" &&
          !this._context.system.previewing
        ) {
          this._saves.noteSceneEntry(scene);
        }
      },
    };
  }

  protected beatHost(): BeatHost {
    const game = this;
    return {
      get stage() {
        return game;
      },
      get coordinator() {
        return game._coordinator;
      },
      get running() {
        return game._state === "running";
      },
      get simulating() {
        return game._planner.simulating;
      },
      get replaying() {
        return game._planner.replaying;
      },
      get holdingFlush() {
        return game._holdingFlush;
      },
      get reachedTarget() {
        return game._planner.reachedTarget;
      },
      get endedAs() {
        return game._runner.endedAs;
      },
      get shownOnScreen() {
        return game._shownBeatOnScreen;
      },
      get shownEnding() {
        return game.shownEnding;
      },
      get history() {
        return game._runHistory;
      },
      get saves() {
        return game._saves;
      },
      present: (instructions, options) =>
        (this._coordinator = new Coordinator(this, instructions, options)),
      dropCoordinator: () => this.dropCoordinator(),
      noteShown: (instructions) => {
        if (!this._planner.simulating) {
          this._runHistory.noteShownChoices(instructions);
          this._shownBeatOnScreen = instructions;
        } else {
          this._planner.noteShown(instructions);
        }
      },
      hold: (instructions) => {
        this._held = { instructions };
      },
      holdStop: (reason) => this.holdStop(reason),
      announceStop: () => this._inspector.announceStop(),
      endingLocation: () =>
        this.getLastExecutedDocumentLocation() ??
        this.documentLocationOf(this._runner.positions.previous()) ??
        this.documentLocationOf(this._planner.startAddress),
      checkpoint: () => this.checkpoint(),
      pause: () => this.pause(),
      notifyAwaitingInteraction: (choices) =>
        this.notifyAwaitingInteraction(choices),
      notifyFinished: (ending) => {
        this.connection.emit(GameFinishedMessage.type.notification(ending));
      },
    };
  }

  protected runnerHost(): RunnerHost {
    const game = this;
    return {
      get simulating() {
        return game._planner.simulating;
      },
      get replaying() {
        return game._planner.replaying;
      },
      get holdingFlush() {
        return game._holdingFlush;
      },
      get recordsExecuted() {
        return game._planner.recordsExecuted;
      },
      get reachedTarget() {
        return game._planner.reachedTarget;
      },
      get interpreter() {
        return game.module.interpreter;
      },
      get inspector() {
        return game._inspector;
      },
      get history() {
        return game._runHistory;
      },
      startPlan: (flow) => this.startPlan(flow),
      forkRun: () => this.forkRun(),
      cancelPreview: () => this.cancelPreview(),
      endTurn: () => {
        this._coordinator?.endTurn();
        this.dropCoordinator();
      },
      releaseAbandonedGates: () => this.module.assets.releaseAbandonedGates(),
      storyReset: () => this._planner.loseTargetWatch(),
      passed: (address) => this._planner.passed(address),
      arriveAtTarget: () => this.arriveAtTarget(),
      stoppedByEngine: () => this._planner.stoppedByEngine(),
      choiceTaken: (menu, index) => {
        this.module.ui.page.choose(index);
        if (!this._planner.simulating) {
          this._runHistory.notePlayedMenu({
            sources: menu.map((choice) => String(choice.address)),
            taken: String(menu[index]?.address),
          });
        }
      },
      report: (message, type, location) => this.Error(message, type, location),
      notifyExecuted: () => this.notifyExecuted(),
      notifyHitBreakpoint: () => this.notifyHitBreakpoint(),
      notifyStepped: () => this.notifyStepped(),
    };
  }

  protected plannerHost(): PlannerHost {
    const game = this;
    return {
      get interpreter() {
        return game.module.interpreter;
      },
      get checkpoints() {
        return game.checkpoints;
      },
      get system() {
        return game._context.system;
      },
      get startingDisplayMode() {
        return game.startingDisplayMode;
      },
      get startPlans() {
        return game.startPlans;
      },
      startPlanKey: (from) => this._saveValueEditor.startPlanKey(from),
      resetModules: () => {
        for (const k of this._moduleNames) {
          this._modules[k]?.load({});
        }
      },
      replayStarted: () => {
        for (const k of this._moduleNames) {
          this._modules[k]?.onReplay();
        }
      },
      replayEnded: () => {
        for (const k of this._moduleNames) {
          this._modules[k]?.onReplayEnd();
        }
      },
      restoreCheckpoint: (index) => this.restoreCheckpoint(index),
      checkpoint: () => this.checkpoint(),
      play: () => this.continue(true),
    };
  }

  protected arriveAtTarget(): boolean {
    if (!this._planner.simulating || !this._planner.reachedTarget) {
      return false;
    }
    this._beats.showSimulatedScreenLine();
    this._planner.reachTarget();
    return true;
  }

  protected debugHost(): DebugHost {
    const game = this;
    return {
      get defines() {
        return game._context;
      },
      get executingLocation() {
        return game._runner.executingLocation;
      },
      get awaiting() {
        return game._runner.awaiting;
      },
      get endedAt() {
        return game.ending?.location ?? null;
      },
      lastExecutedAddress: () => this._runner.lastExecutedAddress(),
    };
  }

  protected checkpointHost(): CheckpointHost {
    return {
      captureBeat: (kind) => this._vm.captureBeat(kind),
      releaseSnapshot: (snapshot) => this._vm.releaseSnapshot(snapshot),
      snapshotNeeds: (snapshot) => this._vm.snapshotNeeds(snapshot),
      snapshotsSize: (snapshots) => this._vm.snapshotsSize(snapshots),
      saveWithoutStory: () => this._saves.buildSave(true, false),
      saveOf: (snapshot) => {
        const routed = this._planner.plannedRoute !== null && this._state !== "running";
        return this._saves.storyAt(snapshot, routed ? "reached" : "beat");
      },
      durableExecuted: (executed) => this._saves.durableExecuted(executed),
      snapshotRuntime: () => this._runner.runtimeState.snapshotFull(),
      drainRuntime: () => this._runner.runtimeState.drainDeltas(),
    };
  }

  protected rollHost(): RollHost {
    const game = this;
    return {
      get destroyed() {
        return game._destroyed;
      },
      get whenDestroyed() {
        return game._whenDestroyed;
      },
      get connection() {
        return game._connection;
      },
      get ui() {
        return game.module.ui;
      },
      get audio() {
        return game.module.audio;
      },
      get assets() {
        return game.module.assets;
      },
      get interpreter() {
        return game.module.interpreter;
      },
      stoppedDepth: () => this._inspector.stoppedDepth(),
      restoreCheckpoint: (index) => this.restoreCheckpoint(index),
      rerunToMenu: () => this._runner.rerunToMenu(),
      leaveShownBeat: () => {
        this._beats.forgetEnding();
        this.dropCoordinator();
      },
      standOnRestored: () => {
        const location = this._runner.standOnLastExecuted();
        return location ? this.getDocumentLocation(location) : null;
      },
      showRestored: (shown) => {
        this._beats.showStartingDisplayMode();
        this._shownBeatOnScreen = shown;
        this.dropCoordinator();
        this._coordinator = new Coordinator(this, shown, {
          settled: "restored",
        });
      },
    };
  }

  protected saveHost(): SaveHost {
    const game = this;
    return {
      get connection() {
        return game._connection;
      },
      get ui() {
        return game.module.ui;
      },
      get previewing() {
        const previewing = game._context.system.previewing;
        return previewing != null && previewing !== false;
      },
      get scene() {
        return game._scenes.current;
      },
      get shown() {
        const instructions = game._shownBeatOnScreen;
        return instructions
          ? {
              instructions,
              imageRecordsBefore: game._coordinator?.imageRecordsBefore,
              styleImageRecordsAfter: game._coordinator?.styleImageRecordsAfter,
            }
          : null;
      },
      get simulatedFrom() {
        return game._planner.simulation !== "none" ? game._planner.simulateFlow : undefined;
      },
      get ending() {
        return game.ending?.kind ?? game._runner.endedAs;
      },
      get endingError() {
        return game.ending?.error ?? game._beats.errorEnding;
      },
      get beatStartInterpreter() {
        return game._runner.beatStartInterpreter;
      },
      get runtimeState() {
        return game._runner.runtimeState;
      },
      set runtimeState(runtime) {
        game._runner.runtimeState = runtime;
      },
      modules: () =>
        this._moduleNames.flatMap((name) => {
          const module = this._modules[name];
          return module ? [[name, module]] : [];
        }),
      lastExecutedAddress: () => this._runner.lastExecutedAddress(),
      lastExecutedLocation: () => this.getLastExecutedDocumentLocation(),
      targetsKeptThroughMenu: (shown) =>
        keptThroughMenu(this, shown, this.module.ui.savedTargets()),
      cancelPreview: () => this.cancelPreview(),
      discardOpenStoryLine: () => this._runner.discardOpenStoryLine(),
      awaitLastExecuted: () => this._runner.awaitLastExecuted(),
      noteChoiceTaken: (menu, index) =>
        this._runner.noteChoiceTaken(menu, index),
      reportDiagnostics: (diagnostics) => this.reportDiagnostics(diagnostics),
      reportUnsavable: (message) => this.Error(message, ErrorType.Error),
      restoreStory: (ended, simulatedFrom) => {
        this._runner.restoreEnding(ended);
        if (simulatedFrom) {
          this._planner.simulation = "success";
          this.simulateFlow = simulatedFrom;
        } else {
          this._runner.tunnelsFrom(null);
        }
      },
      log: (message, severity) => this.log(message, severity),
    };
  }

  protected beginChangesSince(): void {
    const previewing = this._context.system.previewing;
    this._changesSince = {
      program: this.program,
      beat:
        typeof previewing === "number" ? this.beatStart(previewing) : undefined,
      scene: typeof previewing === "number" ? this.sceneOf(previewing) : undefined,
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
    const at = this._programView.locationOf(address);
    return at ? { uri: at.uri, line: at.startLine } : undefined;
  }

  protected noteChangedFlows(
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

  protected syncContextChannels() {
    this._programView.syncContextChannels(
      this._context,
      this._vm,
      this._declarationsCarried,
    );
  }

  protected static refuseDeclared(diagnostics: readonly Diagnostic[]): void {
    const first = diagnostics[0];
    if (first) {
      throw new Error(first.message);
    }
  }

  protected storyHost(
    progress: SystemConfiguration["progress"],
    log: SystemConfiguration["log"],
  ): Host {
    return {
      log: (_level, text) => log?.(text, "info"),
      unixTime: () => Date.now() / 1000,
      clock: () => performance.now() / 1000,
      localOffset: (unixTime) =>
        -new Date(unixTime * 1000).getTimezoneOffset() * 60,
      progress: (at) => progress?.(this, at),
    };
  }

  simulate() {
    this._planner.simulate();
  }

  describeFailedRouteSearch(
    to: ProgramAddress | null | undefined,
  ): SimulationFailure {
    return this._planner.describeFailedRouteSearch(to);
  }

  supports(name: string): boolean {
    return Boolean(this._modules[name]);
  }

  isFunctionFlow(flow: string): boolean {
    return this._programView.isFunctionFlow(flow);
  }

  sceneOf(address: ProgramAddress | null | undefined): string | null {
    return this._programView.sceneOf(address);
  }

  routeStartOf(address: ProgramAddress): string {
    return this._programView.routeStartOf(address);
  }

  routeStartsOf(address: ProgramAddress): string[] {
    return this._programView.routeStartsOf(address);
  }

  jumpStartOf(address: ProgramAddress): string {
    return this._programView.jumpStartOf(address);
  }

  get startingValues(): StartingValues {
    return this._saveValueEditor.startingValues;
  }

  setStartingValues(values: StartingValues): boolean {
    return this._saveValueEditor.setStartingValues(values);
  }

  get startingDisplayMode(): StartingDisplayMode {
    return this._beats.startingDisplayMode;
  }

  setStartingDisplayMode(mode: StartingDisplayMode): boolean {
    return this._beats.setStartingDisplayMode(mode);
  }

  set scriptLineText(lineText: (uri: string, line: number) => string | undefined) {
    this._saveValueEditor.scriptLineText = lineText;
  }

  startPlan(from: string): StartSetting {
    return this._saveValueEditor.startPlan(from);
  }

  readonly startPlans = (from: string): StartSetting => this.startPlan(from);

  startingValueListing(from: string): StartingValueListing {
    return this._saveValueEditor.startingValueListing(from);
  }

  observeScene(address: ProgramAddress | null | undefined): void {
    this._scenes.observe(address);
  }

  async connect(
    send: (message: Message, transfer?: ArrayBuffer[]) => void,
    options: { holdForFirstBeat?: boolean } = {},
  ) {
    this.cancelPreview();
    this._runHistory.forgetShownChoices();
    this.beginChangesSince();
    this._connection.connectOutput(send);
    const epoch = this._connection.beginEpoch();
    const previewing = this._context.system.previewing;
    if (typeof previewing === "number") {
      this.observeScene(previewing);
    } else {
      this._scenes.observeStanding();
    }
    await Promise.all(
      this._moduleNames.map((moduleName) =>
        this._modules[moduleName]?.onConnected(),
      ),
    );
    if (this._connection.epoch !== epoch) {
      return;
    }
    await this.restore();
    if (this._connection.epoch !== epoch) {
      return;
    }
    this.module.ui.markRestored();
    if (previewing == null || previewing === false) {
      await this.module.ui.finishConnect(
        epoch,
        options.holdForFirstBeat === true && this._state !== "running",
      );
    }
  }

  async redisplay(
    send: (message: Message, transfer?: ArrayBuffer[]) => void,
    moved = false,
  ) {
    this.cancelPreview();
    if (moved) {
      this._runHistory.forgetShownChoices();
    }
    this.beginChangesSince();
    this._connection.connectOutput(send);
    const epoch = this._connection.beginEpoch();
    const previewing = this._context.system.previewing;
    if (typeof previewing === "number") {
      this.observeScene(previewing);
    } else {
      this._scenes.observeStanding();
    }
    const shown = this.module.ui.standing?.pictures ?? [];
    await Promise.all([
      this.module.ui.onRedisplay(),
      this.module.assets.onRedisplay(shown),
    ]);
    if (this._connection.epoch !== epoch) {
      return;
    }
    await Promise.all([
      this.module.ui.onRestore(),
      this.module.assets.onRestore(),
    ]);
    if (this._connection.epoch !== epoch) {
      return;
    }
    this.module.ui.markRestored();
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
    const cursorScene = this.sceneOf(cursor) ?? "";
    if (
      since.unmeasured ||
      [...since.scenes].some((scene) => scene !== cursorScene)
    ) {
      return "flows";
    }
    const before = this._programView.sceneProgram;
    if (!before || this._programView.didSceneMapChange(before, cursor)) {
      return "scenes";
    }
    return null;
  }

  standsForMoveTo(cursor: ProgramAddress | null | undefined): boolean {
    const since = this._changesSince;
    return (
      since !== undefined &&
      this.module.ui.standing?.program === since.program &&
      since.beat !== undefined &&
      cursor != null &&
      since.scene === this.sceneOf(cursor) &&
      (since.program === this.program || this.editExtendsRoute(since, cursor)) &&
      this.module.ui.standsForLoadedState()
    );
  }

  protected editExtendsRoute(since: ChangesSince, cursor: ProgramAddress): boolean {
    const route = this._planner.routeOfProgram();
    return (
      since.route !== undefined &&
      route !== undefined &&
      routeExtends(since.route, route, since.rewritten) &&
      this.replaysWithoutWrites(since) &&
      this.editRefusal(since, cursor) === null
    );
  }

  setStartFrom(
    startFrom: { file: string; line: number; address?: ProgramAddress },
    beat: "first" | "last" = "first",
  ) {
    return this._planner.setStartFrom(startFrom, beat);
  }

  possibleBreakpointLines(search: {
    uri: string;
    range: { start: { line: number }; end: { line: number } };
  }): number[] {
    return this._breakpoints.possibleLines(search);
  }

  setBreakpoints(breakpoints: { file: string; line: number }[]) {
    return this._breakpoints.setLines(breakpoints);
  }

  setFunctionBreakpoints(functionBreakpoints: { name: string }[]) {
    return this._breakpoints.setFunctions(functionBreakpoints);
  }

  setDataBreakpoints(dataBreakpoints: { dataId: string }[]) {
    return this._breakpoints.setData(dataBreakpoints);
  }

  static planRoute(
    vm: Vm,
    root: ProgramRoot,
    from: string,
    to: ProgramAddress,
    budget?: RouteBudget,
  ) {
    return RoutePlanner.planRoute(vm, root, from, to, budget);
  }

  searchRoute(
    from: string,
    to: ProgramAddress,
    budget?: RouteBudget,
  ): RoutePlan | null {
    return this._planner.searchRoute(from, to, budget);
  }

  getCheckpoint(seq: string, expected?: ExpectedStep) {
    const index = this._planner.stepCheckpoint(seq, expected);
    return index === null ? null : this.checkpoints.getJson(index);
  }

  jumpShowsBeat(address: ProgramAddress): boolean {
    return this._planner.jumpShowsBeat(address);
  }

  routeResumption(from: string, to: ProgramAddress): RouteResumption {
    return this._planner.routeResumption(from, to);
  }

  get levelZeroStore(): LevelZeroStore {
    return this._planner.levelZeroStore;
  }

  searchesFromLevelZeroWork(from: string, to: ProgramAddress): boolean {
    return this._planner.searchesFromLevelZeroWork(from, to);
  }

  resumePlannedRoute(stepIndex: number, checkpointIndex: number): string | null {
    return this.checkpointJson(
      this.replayPlannedRoute(stepIndex, checkpointIndex),
    );
  }

  replayPlannedRoute(
    stepIndex: number,
    checkpointIndex: number,
  ): StoredCheckpoint | null {
    return this._planner.replayPlannedRoute(stepIndex, checkpointIndex);
  }

  patchAndSimulateRoute(
    newRoute: RoutePlan,
    limits?: { steps: number; checkpoint: number },
  ): string | null {
    return this.checkpointJson(this.replayPatchedRoute(newRoute, limits));
  }

  replayPatchedRoute(
    newRoute: RoutePlan,
    limits?: { steps: number; checkpoint: number },
  ): StoredCheckpoint | null {
    return this._planner.replayPatchedRoute(newRoute, limits);
  }

  start(save: string = ""): void {
    this.cancelPreview();
    this.checkpoints.dropKept();
    this._runHistory.run.clear();
    this._state = "running";
    this._beats.forgetEnding();
    this.notifyStarted();
    this._context.system.previewing = undefined;
    this._previewedAddress = undefined;
    for (const k of this._moduleNames) {
      this._modules[k]?.onStart();
    }
    this._beats.showStartingDisplayMode();
    const resumed = this._saves.takeResumeShown();
    const held = this.module.ui.holdingConnect;
    let started = false;
    try {
      if (resumed !== undefined) {
        this._beats.firstBeatStill = true;
        this._scenes.observeStanding();
        this._saves.noteSceneEntry(null);
        if (resumed && !resumed.choices?.length) {
          this.module.interpreter.requeue(resumed);
          this._saves.noteResumeRequeued();
        }
        this.continue(true);
        this._beats.endResumedEnding();
      } else {
        const simulated = this._planner.simulation === "success";
        if (simulated) {
          this._scenes.observeStanding();
        } else if (this._planner.simulation === "fail") {
          this.module.interpreter.clearQueuedBeats();
          this._runner.rewindStory();
          this.clearChoices("leave choices");
          if (this._planner.startAddress != null) {
            this.jumpTo(this._planner.startAddress, true);
          }
          this.observeScene(this._planner.startAddress);
        } else if (save) {
          this.load(save);
          this._scenes.observeStanding();
        } else if (this._planner.startAddress != null) {
          this.jumpTo(this._planner.startAddress);
          this.observeScene(this._planner.startAddress);
        }
        this._saves.noteFirstScene();
        this._beats.firstBeatStill = held;
        this.continue(simulated);
      }
      started = true;
    } finally {
      this._beats.firstBeatStill = false;
      if (!started || !this._coordinator || this.paused) {
        this.module.ui.showHeldConnect();
      }
    }
    if (this._clock) {
      this._clock.add((time) => this.update(time));
      this._clock.start();
    }
  }

  pause(): void {
    this._paused = true;
    this._pausedAt ??= this.now();
    if (this._clock) {
      this._clock.speed = 0;
    }
  }

  unpause(): void {
    this._paused = false;
    if (this._pausedAt != null) {
      this._pausedFor += this.now() - this._pausedAt;
      this._pausedAt = undefined;
    }
    if (this._clock) {
      this._clock.speed = 1;
    }
  }

  storyLag(): number {
    return this._pausedFor + (this._pausedAt != null ? this.now() - this._pausedAt : 0);
  }

  settledStoryLag(): number {
    return this._pausedFor;
  }

  protected now(): number {
    return this._context.system?.now?.() ?? 0;
  }

  resume(): boolean {
    const paused = this._paused;
    const advances = !paused || this.awaitingResume;
    this.unpause();
    if (!advances) {
      return false;
    }
    try {
      return this.continue();
    } catch (e) {
      if (paused) {
        this.pause();
      }
      throw e;
    }
  }

  recheckReadiness() {
    if (!this._destroyed && !this.paused) {
      this._coordinator?.recheckReadiness();
    }
  }

  update(time: Clock) {
    if (!this._destroyed && !this.paused) {
      for (const k of this._moduleNames) {
        this._modules[k]?.onUpdate(time);
      }
      if (this._coordinator) {
        this._coordinator.onUpdate(time);
      }
    }
  }

  async restore(): Promise<void> {
    await Promise.all(
      this._moduleNames.map((k) => this._modules[k]?.onRestore()),
    );
  }

  destroy(): void {
    this.cancelPreview();
    this._destroyed = true;
    this._settleDestroyed();
    this._clock?.stop();
    this._clock?.dispose();
    for (const k of this._moduleNames) {
      this._modules[k]?.onDestroy();
    }
    this._scenes.reset();
    this._moduleNames = [];
    this._connection.incoming.removeAllListeners();
    this._connection.outgoing.removeAllListeners();
    this.dropCoordinator();
  }

  updateCheckpointState(module: object): void {
    const name = this._moduleNames.find((k) => this._modules[k] === module);
    if (name && this.checkpoints.length > 0) {
      this.checkpoints.replaceModuleState(
        this.checkpoints.length - 1,
        name,
        this._modules[name]!.state,
      );
    }
  }

  checkpoint(): void {
    this.checkpoints.capture();
    this._planner.noteCheckpoint();
  }

  protected forkRun(): void {
    if (this._runHistory.forkRun()) {
      this._planner.forgetCheckpointsFrom(this.checkpoints.length);
    }
  }

  get history(): GameHistory {
    return this._runHistory.history;
  }

  rollBack(to: RollTarget, choice?: number): Promise<RollResult> {
    return this._runHistory.rollBack(to, choice);
  }

  rollForward(to: RollTarget): Promise<RollResult> {
    return this._runHistory.rollForward(to);
  }

  protected rollForwardOnTap(): void {
    this.rollForward("beat").catch((e) => this.log(e, "error"));
  }

  save(): string {
    return this._saves.buildSave(false);
  }

  load(saveJSON: string) {
    return this._saves.loadProgramSave(saveJSON);
  }

  saveHere(entry?: SaveValues): GameSave | null {
    return this._saves.saveHere(entry);
  }

  loadToResume(saveJSON: string): boolean {
    return this._saves.loadToResume(saveJSON);
  }

  saveRefusal(saveJSON: string): string | null {
    return this._saves.saveRefusal(saveJSON);
  }

  saveValuesOf(saveJSON: string): SaveValues {
    return this._saveValueEditor.saveValuesOf(saveJSON);
  }

  saveListing(save: SaveSource, start: string, keep: readonly string[] = []): SaveListed {
    return this._saveValueEditor.saveListing(save, start, keep);
  }

  saveStartingValuesOf(save: SaveSource, start: string): StartingValueSet {
    return this._saveValueEditor.saveStartingValuesOf(save, start);
  }

  editSave(save: SaveSource, key: string, value: string): SaveSource {
    return this._saveValueEditor.editSave(save, key, value);
  }

  playableSave(save: SaveSource): SaveSource {
    return this._saveValueEditor.playableSave(save);
  }

  newestCheckpoint(): StoredCheckpoint | null {
    return this._planner.newestCheckpoint();
  }

  checkpointJson(checkpoint: StoredCheckpoint | null): string | null {
    return checkpoint ? this.checkpoints.jsonOf(checkpoint) : null;
  }

  loadCheckpoint(checkpoint: StoredCheckpoint): boolean {
    return this._saves.loadCheckpoint(checkpoint);
  }

  restoreCheckpoint(index: number): boolean {
    return this._saves.restoreCheckpoint(index);
  }

  async onReceive(
    msg: RequestMessage | NotificationMessage,
  ): Promise<
    | { error: ResponseError; transfer?: ArrayBuffer[] }
    | { result: unknown; transfer?: ArrayBuffer[] }
    | { transfer?: ArrayBuffer[] }
    | undefined
  > {
    for (const k of this._moduleNames) {
      const module = this._modules[k];
      if (module) {
        if ("id" in msg) {
          return module.onReceiveRequest(msg);
        }
        module.onReceiveNotification(msg);
      }
    }
    if (this._coordinator) {
      this._coordinator.onMessage(msg);
    }
    return undefined;
  }

  reset() {
    this.cancelPreview();
    this._beats.forgetEnding();
    this._saves.forgetErrorEnding();
    this._runner.rewindStory();
    this._scenes.reset();
    for (const k of this._moduleNames) {
      const module = this._modules[k];
      if (module) {
        module.reset();
      }
    }
  }

  continue(preserveExecutionInfo?: boolean) {
    return this._runner.continue(preserveExecutionInfo);
  }

  step(traversal: Traversal = "continue"): boolean {
    return this._runner.step(traversal);
  }

  noteCall(record: CallRecord): void {
    this._runner.noteCall(record);
  }

  reportDiagnostics(diagnostics: readonly Diagnostic[]): void {
    this._runner.reportDiagnostics(diagnostics);
  }

  autoAdvancedToContinue() {
    if (this.ending || this._runHistory.run.behindLatest) {
      return;
    }
    this.notifyAutoAdvancedToContinue();
    this.continue();
  }

  clickedToFinishRun() {
    if (this.ending) {
      return;
    }
    if (this._runHistory.run.behindLatest) {
      this.rollForwardOnTap();
      return;
    }
    this.notifyClickedToContinue();
    this._beats.finishRun(() => this.continue());
  }

  clickedToContinue() {
    if (this.ending) {
      return;
    }
    if (this._runHistory.run.behindLatest) {
      this.rollForwardOnTap();
      return;
    }
    this.notifyClickedToContinue();
    this.continue();
  }

  chosePathToContinue(index: number) {
    if (this.ending) {
      return;
    }
    const menu = this._runner.menuShowing();
    if (!Number.isInteger(index) || index < 0 || index >= menu.length) {
      throw new Error("choice out of range");
    }
    const beat = this._runHistory.run.current;
    let made: { checkpoint: number; text: string } | null = null;
    if (beat?.shown.choices?.length) {
      made = {
        checkpoint: beat.checkpoint,
        text: this.module.interpreter
          .plainText(menu[index]?.parts ?? [])
          .trim(),
      };
      if (this._runHistory.run.behindLatest) {
        if (beat.chosen === index) {
          this.rollForwardOnTap();
          return;
        }
        this.forkRun();
      }
      beat.chosen = index;
    }
    const picked = menu[index]?.address;
    const option = picked === undefined ? null : this.documentLocationOf(picked);
    this._runHistory.forgetShownChoices();
    this._runner.choose(menu, index);
    this.checkpoint();
    this.notifyChosePathToContinue(option, made);
    this.continue();
  }

  clearChoices(reason: "leave choices" | "rollback cleanup") {
    this._runHistory.clearChoices(reason);
  }

  jumpTo(address: ProgramAddress, withStartingValues = false) {
    this._runner.jumpTo(address, withStartingValues);
  }

  jumpToFlow(flow: string) {
    this._runner.jumpToFlow(flow);
  }

  protected notifyHitBreakpoint() {
    const beat = this._beats.stopAt("breakpoint");
    this._runHistory.run.markHeld();
    this.connection.emit(
      GameHitBreakpointMessage.type.notification({
        location: this.getDocumentLocation(this._runner.executingLocation),
        beat,
      }),
    );
  }

  protected notifyAwaitingInteraction(choices: boolean) {
    this.connection.emit(
      GameAwaitingInteractionMessage.type.notification({
        location: this.getDocumentLocation(this._runner.awaitInteraction()),
        choices,
      }),
    );
  }

  shownBeat(finished: boolean) {
    this.connection.emit(GameShownBeatMessage.type.notification({ finished }));
  }

  protected notifyAutoAdvancedToContinue() {
    this.connection.emit(
      GameAutoAdvancedToContinueMessage.type.notification({
        location: this.getDocumentLocation(this._runner.executingLocation),
      }),
    );
  }

  protected notifyClickedToContinue() {
    this.connection.emit(
      GameClickedToContinueMessage.type.notification({
        location: this.getDocumentLocation(this._runner.executingLocation),
      }),
    );
  }

  protected notifyChosePathToContinue(
    option: DocumentLocation | null,
    made: { checkpoint: number; text: string } | null,
  ) {
    this.connection.emit(
      GameChosePathToContinueMessage.type.notification({
        location: this.getDocumentLocation(this._runner.executingLocation),
        ...(option ? { option } : {}),
        ...(made ?? {}),
      }),
    );
  }

  protected notifyStarted() {
    this.connection.emit(GameStartedMessage.type.notification({}));
  }

  protected notifyStartedThread(threadIndex: number) {
    this.connection.emit(
      GameStartedThreadMessage.type.notification({ threadId: threadIndex }),
    );
  }

  protected notifyExitedThread(threadIndex: number) {
    this.connection.emit(
      GameExitedThreadMessage.type.notification({ threadId: threadIndex }),
    );
  }

  protected notifyPreviewed(address: ProgramAddress) {
    const location = this.getDocumentLocation(this.scriptLocationOf(address));
    this.connection.emit(
      GamePreviewedMessage.type.notification({
        location,
        address,
      }),
    );
  }

  protected executedParams(): GameExecutedParams {
    const detailed = this.reportsExecutedLines;
    let first: ScriptLocation | undefined;
    let last: ScriptLocation | undefined;
    let lastAddress: ProgramAddress | undefined;
    const lines = new Map<string, Set<number>>();
    const lastLines = new Map<string, number>();
    const root = this.root;
    const executed = this._runner.runtimeState.pathsExecutedThisFrame;
    const untakenOption = (uri: string, line: number) => {
      const entries = root.optionEntriesOn(uri, line);
      return !!entries && !entries.some((entry) => executed.has(entry));
    };
    executed.forEach((p) => {
      if (typeof p !== "number") {
        return;
      }
      lastAddress = p;
      const l = this.scriptLocationOf(p);
      if (!l) {
        return;
      }
      first ??= l;
      last = l;
      if (detailed) {
        const uri = this._programView.scriptUri(l[0]);
        for (let line = l[1]; line <= l[3]; line++) {
          if (untakenOption(uri, line)) {
            continue;
          }
          let set = lines.get(uri);
          if (!set) {
            set = new Set();
            lines.set(uri, set);
          }
          if (!set.has(line)) {
            set.add(line);
            lastLines.set(uri, line);
          }
        }
      }
    });
    let executedLines: Record<string, ExecutedLines> | undefined;
    if (detailed) {
      executedLines = {};
      for (const [uri, set] of lines) {
        executedLines[uri] = {
          ranges: lineRanges(set),
          last: lastLines.get(uri)!,
        };
      }
    }
    const failed = this._planner.simulation === "fail";
    return {
      simulateFlow: this._planner.simulateFlow,
      simulateLocation:
        failed && this._planner.simulateFlow != null
          ? (this.flowDocumentLocationOf(this._planner.simulateFlow) ?? undefined)
          : undefined,
      startLocation:
        failed && this._planner.startAddress != null
          ? (this.documentLocationOf(this._planner.startAddress) ?? undefined)
          : undefined,
      executedLines,
      firstLocation: first ? this.getDocumentLocation(first) : undefined,
      lastLocation: last ? this.getDocumentLocation(last) : undefined,
      lastExecutedAddress: detailed ? lastAddress : undefined,
      conditions: detailed ? [...this._runner.runtimeState.conditionsEncountered] : [],
      choices: [...this._runner.runtimeState.choicesEncountered],
      state: this._state,
      restarted: this._restarted,
      simulation: this._planner.simulation,
      simulationFailure:
        this._planner.simulation === "fail" ? this._planner.simulationFailure : undefined,
      route: this._planner.previewRoute,
      history: this.history,
    };
  }

  previewRouteOf(route: RoutePlan, source?: ScriptSource): PreviewRoute {
    return this._planner.previewRouteOf(route, source);
  }

  static routeMenus(route: RoutePlan): RunMenu[] {
    return routeMenus(route);
  }

  runMenus(route: RunMenu[]): RunMenu[] {
    return runMenus(route, this._runHistory.playedMenus);
  }

  runMeetings(menus: RunMenu[]): RunMeeting[] | null {
    return runMeetings(this._programView, menus, this.pinnedOptions);
  }

  protected notifyExecuted(params: GameExecutedParams = this.executedParams()) {
    const beat = this._runHistory.run.current;
    if (beat && !beat.executed && !this._runHistory.run.behindLatest && this._beats.recordsRun()) {
      beat.executed = params;
    }
    this.connection.emit(GameExecutedMessage.type.notification(params));
  }

  protected holdStop(reason: HeldStop["reason"]) {
    this._inspector.holdStop({
      reason,
      beat: this._runHistory.run.current,
      runMoves: this._runHistory.run.moves,
      address: this._runner.positions.previous(),
      location: this._runner.executingLocation,
      queued: this.module.interpreter.hasQueuedBeats,
    });
  }

  protected notifyStepped() {
    const beat = this._beats.stopAt("step");
    this.connection.emit(
      GameSteppedMessage.type.notification({
        location: this.getDocumentLocation(this._runner.executingLocation),
        beat,
        history: this.history,
      }),
    );
  }

  getEvaluationContext(threadId?: number, frameId?: number, named?: string): any {
    return this._inspector.getEvaluationContext(threadId, frameId, named);
  }

  getEvaluationValues(
    threadId?: number,
    frameId?: number,
    named?: string,
  ): Map<string, unknown> {
    return this._inspector.getEvaluationValues(threadId, frameId, named);
  }

  getVarVariables(): Variable[] {
    return this._inspector.getVarVariables();
  }

  getBuiltinVariables(): Variable[] {
    return this._inspector.getBuiltinVariables();
  }

  getDefineVariables(): Variable[] {
    return this._inspector.getDefineVariables();
  }

  setVariable(
    scope: "vars" | "temps",
    name: string,
    text: string,
    threadId?: number,
    frameId?: number,
  ): Variable {
    return this._inspector.setVariable(scope, name, text, threadId, frameId);
  }

  setChildVariable(varRef: number, key: string, text: string): Variable {
    return this._inspector.setChildVariable(varRef, key, text);
  }

  getTempVariables(threadId?: number, frameId?: number): Variable[] {
    return this._inspector.getTempVariables(threadId, frameId);
  }

  getChildVariables(varRef: number): Variable[] {
    return this._inspector.getChildVariables(varRef);
  }

  getValueVariables(value: any): Variable[] {
    return this._inspector.getValueVariables(value);
  }

  getVariableInfo(
    name: string,
    value: unknown,
    presentationHint?: VariablePresentationHint,
    scopePath?: string,
  ): Variable {
    return this._inspector.getVariableInfo(
      name,
      value,
      presentationHint,
      scopePath,
    );
  }

  clearVariableReferences() {
    this._inspector.clearVariableReferences();
  }

  getThreads(): Thread[] {
    return this._inspector.getThreads();
  }

  getStackTrace(
    threadId: number,
    startFrame: number = 0,
    levels?: number,
  ): { stackFrames: StackFrame[]; totalFrames: number } {
    return this._inspector.getStackTrace(threadId, startFrame, levels);
  }

  protected Error(
    message: string,
    type: ErrorType,
    location: ScriptLocation | null = this._runner.executingLocation,
  ) {
    if (type === ErrorType.Error) {
      this._runtimeErrorsReported += 1;
    }
    const documentLocation = this.getDocumentLocation(location);
    if (this._planner.replaying) {
      this._planner.noteError(message, type, documentLocation);
      return;
    }
    this.connection.emit(
      GameEncounteredRuntimeErrorMessage.type.notification({
        message,
        type,
        location: documentLocation,
        state: this._state,
      }),
    );
    if (type === ErrorType.Error) {
      this._beats.noteError(message, documentLocation, this._runner.stepping);
    }
  }

  warn(message: string, location?: ScriptLocation) {
    this.Error(message, ErrorType.Warning, location);
  }

  log(message: unknown, severity: "info" | "warning" | "error" = "info") {
    this._context.system.log?.(message, severity);
  }

  startDebugging() {
    this._context.system.debugging = true;
  }

  stopDebugging() {
    this._context.system.debugging = false;
  }

  markPreviewing(previewAddress?: ProgramAddress): void {
    this._context.system.previewing =
      previewAddress != null ? previewAddress : true;
  }

  protected runPreview(previewAddress: ProgramAddress) {
    if (this._planner.simulation === "success") {
      this.continue(true);
      return;
    }
    this.module.interpreter.clearQueuedBeats();
    this._planner.startAddress = previewAddress;
    this.jumpTo(previewAddress, true);
    this.continue();
  }

  get holdingFlush(): boolean {
    return this._holdingFlush;
  }

  async preview(
    file: string,
    line: number,
    runFrom?: ProgramAddress,
    address?: ProgramAddress,
    options?: { playId?: number },
  ): Promise<ProgramAddress | null> {
    if (this._state === "running") {
      return null;
    }
    const playId = options?.playId;
    const play = playId != null;
    const previewAddress =
      address ?? this.locator.addressAt(file, line, { beat: "last" });
    if (previewAddress == null) {
      this._previewShowsBeat = false;
      this._previewShownDescription = null;
      this.cancelPreview();
      this.module.assets.releaseAbandonedGates();
      this.module.ui.reveal();
      return null;
    }
    if (this._previewedAddress === previewAddress && !play) {
      this.settleBeatPlay();
      if (this._pendingPreview) {
        this._pendingPreview.playId = undefined;
      } else if (this._previewAudio) {
        this.module.audio.restartPending();
      }
      return this._pendingPreview?.promise ?? previewAddress;
    }
    this.cancelPreview();
    this._previewFrom = address === undefined ? { file, line } : { file, line, address };
    this._previewAddress = previewAddress;
    this._runner.executeFrom([-1, -1, -1, -1, -1]);
    if (this._state === "initial") {
      this._state = "previewing";
    }
    this._context.system.previewing = previewAddress;
    this._previewedAddress = previewAddress;
    const generation = ++this._previewGeneration;
    this._holdingFlush = true;
    let held: { instructions: Instructions | null } | null = null;
    try {
      this.observeScene(previewAddress);
      this.runPreview(runFrom ?? previewAddress);
    } finally {
      this._holdingFlush = false;
      held = this._held;
      this._held = null;
      this.dropCoordinator();
    }
    const executed = this.executedParams();
    this._previewShowsBeat = held?.instructions != null;
    this._previewShownDescription =
      held?.instructions != null ? describeShownBeat(held.instructions) : null;
    const gate = this.module.assets.gatePreviewBeat(
      held?.instructions ?? null,
      play,
    );
    this.clearChoices("leave choices");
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

  async previewNothing(
    send: (message: Message, transfer?: ArrayBuffer[]) => void,
    superseded: () => boolean,
  ): Promise<boolean> {
    if (this._previewAudio) {
      this.module.audio.silence();
    }
    this.reset();
    this._runner.runtimeState = new RuntimeState();
    this._planner.forgetRoute();
    this._previewFrom = undefined;
    this._previewAddress = undefined;
    this._previewEnding = null;
    if (this._state === "initial") {
      this._state = "previewing";
    }
    this.markPreviewing();
    this._previewShowsBeat = false;
    this._previewShownDescription = null;
    await this.connect(send);
    if (superseded()) {
      return false;
    }
    this.module.ui.setWaitingIndicator("continuemark", "hidden", true);
    this.module.ui.reveal();
    this.module.ui.sweepReconcile();
    this.notifyExecuted();
    return true;
  }

  protected async displayWhenResident(
    previewAddress: ProgramAddress,
    generation: number,
    instructions: Instructions | null,
    executed: GameExecutedParams,
    gate: { settled: Promise<unknown>; release: () => void },
    cancelled: Promise<void>,
  ): Promise<ProgramAddress | null> {
    try {
      await Promise.race([gate.settled, cancelled]);
      if (generation !== this._previewGeneration || this._destroyed) {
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

  protected showPreviewEnding(): void {
    const ending = this._previewEnding;
    this._beats.showEndingOnPage(ending?.kind ?? null);
    if (!ending) {
      return;
    }
    this.module.ui.setWaitingIndicator("continuemark", "hidden", true);
    closeMenuAtEnd(this, true);
    this.module.ui.streams.end();
    if (ending.kind === "fin") {
      this.module.ui.openEnding();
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
    this.showPreviewEnding();
    this.notifyExecuted(executed);
    for (const k of this._moduleNames) {
      this._modules[k]?.onPreview();
    }
    this._coordinator = this._beatPlay?.coordinator ?? null;
    this.notifyPreviewed(previewAddress);
    if (this._beatPlay && this._clock) {
      this._clock.add(this._tickBeatPlay);
      this._clock.start();
    }
  }

  protected cancelPreview(): void {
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

  protected _beatPlay: BeatPlay<typeof this> | null = null;

  protected readonly _tickBeatPlay = (time: Clock) => this.update(time);

  protected _previewAudio = false;

  get previewAudio(): boolean {
    return this._previewAudio;
  }

  setPreviewAudio(enabled: boolean): void {
    if (this._previewAudio === enabled) {
      return;
    }
    this._previewAudio = enabled;
    if (!this._context.system.previewing || this._state === "running") {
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

  protected _previewShowsBeat = false;

  get previewShowsBeat(): boolean {
    return this._previewShowsBeat;
  }

  protected _previewShownDescription: ShownBeatDescription | null = null;

  get previewShownDescription(): ShownBeatDescription | null {
    return this._previewShownDescription;
  }

  get playingBeat(): boolean {
    return this._beatPlay != null;
  }

  protected beatPlayed(): void {
    this.checkpoints.truncate(this.checkpoints.length - 1);
    this.checkpoint();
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
    this._beatPlay = null;
    this.module.ui.setBeatPlaying(false);
    if (this._coordinator === play.coordinator) {
      this._coordinator = null;
    }
    play.coordinator.release();
    if (this._clock && this._state !== "running") {
      this._clock.remove(this._tickBeatPlay);
      this._clock.stop();
    }
    this.connection.emit(
      GamePlayedBeatMessage.type.notification({ playId: play.id }),
    );
  }

  protected displayHeld(
    instructions: Instructions | null,
    playId?: number,
  ) {
    const audio = this.module.audio;
    if (playId != null) {
      audio.settlePreview();
      this.module.ui.sweepBeforePlay();
    }
    this.dropCoordinator();
    if (instructions) {
      this._coordinator = new Coordinator(
        this,
        instructions,
        playId != null ? { playId, played: () => this.beatPlayed() } : undefined,
      );
      if (playId != null) {
        this._beatPlay = { id: playId, coordinator: this._coordinator };
      }
      this._runHistory.noteShownChoices(instructions);
      if (
        !this._coordinator.shouldContinue() &&
        (!(instructions.load || instructions.cutscene) ||
          (instructions.choices?.length ?? 0) > 0)
      ) {
        this.notifyAwaitingInteraction(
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
    this.checkpoint();
    if (!this._coordinator) {
      this.module.ui.reveal();
    }
  }

  getLastExecutedDocumentLocation() {
    return this._runner.lastExecutedDocumentLocation();
  }

  scriptLocationOf(
    address: ProgramAddress | null | undefined,
  ): ScriptLocation | undefined {
    return this._programView.scriptLocationOf(address);
  }

  documentLocationOf(
    address: ProgramAddress | null | undefined,
  ): DocumentLocation | null {
    return this._programView.documentLocationOf(address);
  }

  getDocumentLocation(location: ScriptLocation | null | undefined) {
    return this._programView.documentLocation(location);
  }

  flowDocumentLocationOf(flow: string): DocumentLocation | null {
    return this._programView.flowDocumentLocationOf(flow);
  }

  static documentLocation(
    program: SparkProgram,
    scripts: string[],
    location: ScriptLocation | null | undefined,
  ): DocumentLocation {
    return documentLocationIn(program, scripts, location);
  }
}
