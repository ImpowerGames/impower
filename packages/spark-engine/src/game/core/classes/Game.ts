import type { Message } from "@impower/jsonrpc/src/common/types/Message";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ResponseError } from "@impower/jsonrpc/src/common/types/ResponseError";
import {
  TOP_LEVEL_START,
  type ProgramAddress,
  type ProgramLocator,
} from "@impower/sparkdown/src/compiler/types/ProgramAddress";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { ProgramStory } from "@impower/sparkdown/src/program/ProgramStory";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  createStoryVm,
  type StoryVm,
} from "@impower/sparkdown/src/program/storyVm/StoryVm";
import type {
  CallRecord,
  Choice,
  Diagnostic,
  Ending as StoryEnding,
  Host,
  Literal,
  RunResult,
  SnapshotId,
  Standing,
  Stop,
  Value,
  Vm,
} from "@impower/sparkdown/src/vm";
import {
  durableAddress,
  placeDurableAddress,
  placesStatement,
  statementSave,
  type SavedFrameScopes,
} from "@impower/sparkdown/src/program/ProgramSave";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import { START_FLOW_NAME } from "@impower/sparkdown/src/program/ProgramSymbols";
import {
  buildRouteSimulator,
  callDepthExceededMessage,
  lastSearchStats,
  planRoute,
  runAhead,
  showsBeatAhead,
  type RunAhead,
  routeChargeAt,
  stepsBeforeDeparture,
  stepsBeforePinMet,
  stepsBeforeTargetDecision,
  type LevelZeroStore,
  type LevelZeroWork,
  type SearchOptions,
  type RoutePlan,
  type RouteResumePoint,
  type RouteSimulator,
} from "@impower/sparkdown/src/compiler/utils/planRoute";
import {
  routeDecisions,
  type ScriptStructure,
} from "@impower/sparkdown/src/compiler/utils/routeDecisions";
import {
  applyStartValues,
  carryStoreListing,
  globalsDeclaredBy,
  startPlanKey,
  startPlanOf,
  startStoryAt,
  startingValueListing,
  startingValueTargets,
  valueOfLiteral,
  type StartPlan,
  type StartingValueSource,
} from "@impower/sparkdown/src/program/startingValues";
import {
  ownEntry,
  parseLiteral,
  type StartingValueListing,
  type StartingValueSet,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";
import {
  applySaveValueChanges,
  countFormKey,
  countOfFormKey,
  formKeyedValues,
  isFormKey,
  isPlaceKey,
  lineKeyedValues,
  readStoryValues,
  savedFrameValues,
} from "@impower/sparkdown/src/program/saveValues";
import {
  localKey,
  readLocalKey,
  saveStartingValues,
  sharedLocalFrames,
  withSavedLocal,
  withSavedValue,
  type SaveValues,
} from "@impower/sparkdown/src/program/saveValueSet";
import {
  pinnedNotOffered,
  pinnedOptionsOf,
  type PinnedOptions,
  type RoutePin,
} from "@impower/sparkdown/src/compiler/utils/routePins";
import type { SimulationError } from "@impower/sparkdown/src/compiler/types/SimulationError";
import { uuid } from "@impower/sparkdown/src/compiler/utils/uuid";
import { rootLocator } from "@impower/sparkdown/src/compiler/utils/programLocator";
import {
  executionWatch,
  type WatchedStory,
} from "@impower/sparkdown/src/runtime/ExecutionWatch";
import { ambientReads } from "@impower/sparkdown/src/runtime/AmbientReads";
import { storyDraws } from "@impower/sparkdown/src/runtime/StoryRandom";
import { ErrorType as InkErrorType } from "@impower/sparkdown/src/runtime/Error";
import type { CallStack } from "@impower/sparkdown/src/runtime/CallStack";
import { InkObject } from "@impower/sparkdown/src/runtime/Object";
import { PushPopType } from "@impower/sparkdown/src/runtime/PushPop";
import {
  NullValue,
  ObjectValue,
  VariablePointerValue,
} from "@impower/sparkdown/src/runtime/Value";
import type {
  VariableBinding,
  WriteWatch,
} from "@impower/sparkdown/src/runtime/VariablesState";
import { DEFAULT_MODULES } from "../../modules/DEFAULT_MODULES";
import { beatIndexIn } from "../../modules/assets/utils/previewWindow";
import {
  pickImageRecords,
  pickStyleImageRecords,
  writeImageRecords,
  writeStyleImageRecords,
  type ImageRecords,
  type StyleImageRecords,
  type UIState,
} from "../../modules/ui/classes/UIModule";
import type { RecursiveReadonly } from "../types/RecursiveReadonly";
import { ErrorType } from "../enums/ErrorType";
import type { Breakpoint } from "../types/Breakpoint";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameEnding } from "../types/GameEnding";
import type {
  PreviewRoute,
  PreviewRouteDecision,
  PreviewRouteOption,
  RunMeeting,
  RunMenu,
  ScriptSource,
} from "../types/PreviewRoute";
import type { ShownBeatDescription } from "../types/ShownBeatDescription";
import { conditionText } from "../utils/conditionText";
import { describeShownBeat } from "../utils/describeShownBeat";
import type { ExecutedLines } from "../types/ExecutedLines";
import type { GameConfiguration } from "../types/GameConfiguration";
import type { GameContext } from "../types/GameContext";
import type { GameState } from "../types/GameState";
import type { InstanceMap } from "../types/InstanceMap";
import type { Instructions } from "../types/Instructions";
import type { AudioInstruction } from "../types/Instruction";
import type { RouteResumption } from "../types/RouteResumption";
import type {
  GameHistory,
  RollResult,
  RollTarget,
  SettledBeat,
} from "../types/RunHistory";
import { HISTORY_REASONS } from "../constants/HISTORY_REASONS";
import { ownList } from "../utils/ownEntry";
import { SceneTracker } from "./SceneTracker";
import type { GameSave, SaveListed, SaveSource } from "../types/GameSave";
import type { SaveData } from "../types/SaveData";
import type { HeldStop } from "../types/HeldStop";
import type { StoppedBeat } from "../types/StoppedBeat";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { StackFrame } from "../types/StackFrame";
import type { SystemConfiguration } from "../types/SystemConfiguration";
import type { Thread } from "../types/Thread";
import type { Variable,VariablePresentationHint } from "../types/Variable";
import { buildDefinesContext } from "../utils/buildContextFromStory";
import { lineRanges } from "../utils/executedLineRanges";
import {
  programAssignmentAddresses,
  programBreakpointLines,
  programEntryCode,
  programFunctionAddress,
  runsAfterReset,
} from "../utils/programBreakpoints";
import {
  levelZeroHolds,
  validAddressPrefixLength,
} from "../utils/routeResume";
import { storyPositions, type StoryPositions } from "../utils/storyPositions";
import { CheckpointStore, type StoredCheckpoint } from "./CheckpointStore";
import { Clock } from "./Clock";
import { Connection } from "./Connection";
import { Coordinator } from "./Coordinator";
import type { StartingDisplayMode } from "./messages/SetStartingDisplayModeMessage";
import { TEXTSTREAM_LAYOUT } from "./presenters/InteractiveFictionPresenter";
import {
  closeMenuAtEnd,
  initialLayouts,
  keptThroughMenu,
  MENU_LAYOUT,
  menuLeavesWithItsLayout,
  openInitialLayouts,
} from "./presenters/textLayouts";
import { markRun, streamRun } from "./presenters/streamRuns";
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
import { GameRolledMessage } from "./messages/GameRolledMessage";
import { GameSavedSceneEntryMessage } from "./messages/GameSavedSceneEntryMessage";
import { GameStartedMessage } from "./messages/GameStartedMessage";
import { GameStartedThreadMessage } from "./messages/GameStartedThreadMessage";
import { GameShownBeatMessage } from "./messages/GameShownBeatMessage";
import { GameSteppedMessage } from "./messages/GameSteppedMessage";
import { Module } from "./Module";
import { RecencySet, type RecencyEntry } from "./RecencySet";
import { RunRecord } from "./RunRecord";
import { RuntimeState } from "./RuntimeState";

const CHECKPOINT_BYTE_BUDGET = 64 * 1024 * 1024;

const CARRY_LIMIT = 100;

const SKIPPED_AUDIO_CHANNELS: ReadonlySet<string> = new Set(["typewriter", "voice"]);

export type DefaultModuleConstructors = typeof DEFAULT_MODULES;

export type GameModules = InstanceMap<DefaultModuleConstructors>;

export type M = { [name: string]: Module };

export interface RouteStarts {
  startPlans?: (from: string) => StartPlan | undefined;
}

interface VariableOrigin {
  scope: "vars" | "temps";
  threadId?: number;
  frameId?: number;
  path: string[];
}

const isEvaluable =(value: unknown, depth = 0): boolean => {
  if (value === undefined || typeof value === "function") {
    return false;
  }
  if (value === null || typeof value !== "object") {
    return true;
  }
  if (value instanceof Map || value instanceof Set || depth > 8) {
    return false;
  }
  return Object.values(value).every(
    (item) => item === undefined || isEvaluable(item, depth + 1),
  );
};

export const evaluationRecord = (
  values: ReadonlyMap<string, unknown>,
): Record<string, unknown> => {
  const record: Record<string, unknown> = Object.create(null);
  for (const [key, value] of values) {
    Object.defineProperty(record, key, {
      value: value instanceof Map ? evaluationRecord(value) : value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return record;
};

const sameLocation = (
  a: ScriptLocation | null | undefined,
  b: ScriptLocation | null | undefined,
): boolean => {
  if (!a || !b) {
    return !a && !b;
  }
  return a.length === b.length && a.every((value, i) => value === b[i]);
};

const drawsSettled = (beat: Instructions): boolean =>
  !beat.load?.length &&
  !beat.cutscene?.length &&
  Object.values(beat.image ?? {}).every((events) => events.length === 0) &&
  Object.entries(beat.audio ?? {}).every(
    ([target, events]) => target === "typewriter" || events.length === 0,
  );

interface BeatPlay<G extends Game> {
  id: number;
  coordinator: Coordinator<G>;
}

interface Stage {
  text: string[];
  image: string[];
  style: Map<string, string[]>;
  attributes: Map<string, string[]>;
  layout: string[];
}

const stageOf = (state: RecursiveReadonly<UIState>): Stage => ({
  text: Object.keys(state.text ?? {}),
  image: Object.keys(state.image ?? {}),
  style: new Map(
    Object.entries(state.style ?? {}).map(([target, set]) => [
      target,
      Object.keys(set ?? {}),
    ]),
  ),
  attributes: new Map(
    Object.entries(state.attributes ?? {}).map(([target, set]) => [
      target,
      Object.keys(set ?? {}),
    ]),
  ),
  layout: (state.layout ?? []).map((layout) => layout.name),
});

const unsetKeys = (
  keys: string[],
  kept: Readonly<Record<string, string | null>> | undefined,
): Record<string, null> | null => {
  const unset = keys.filter((key) => kept?.[key] == null);
  return unset.length > 0
    ? Object.fromEntries(unset.map((key) => [key, null]))
    : null;
};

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

  protected _vm!: StoryVm;

  protected _host!: Host;

  get vm(): Vm {
    return this._vm;
  }

  get story(): ProgramStory {
    return this._vm.story;
  }

  protected _storyEnded: StoryEnding | null = null;

  protected _tunnelEndsAtBase = false;

  protected _tunnelEndedAt: ProgramAddress | null = null;

  protected _seed: number | undefined;


  protected _scripts: string[] = [];
  get scripts() {
    return this._scripts;
  }

  protected _coordinator: Coordinator<typeof this> | null = null;

  protected _holdingFlush = false;

  protected _held: { instructions: Instructions | null } | null = null;

  protected _finishingRun: { audio: Record<string, AudioInstruction[]> } | null = null;

  protected _carrying = false;

  protected _previewGeneration = 0;

  protected _pendingPreview: {
    address: ProgramAddress;
    generation: number;
    promise: Promise<ProgramAddress | null>;
    abandon: () => void;
    cancel: () => void;
    playId?: number;
  } | null = null;

  protected _shownChoices: string[] = [];

  protected _executionStepLimit = 2_000_000;

  protected _executionStepsRemaining = 2_000_000;

  protected _callDepthLimit = 5_000;

  protected _executionBudgetExhausted = false;

  protected _executingAddress: ProgramAddress | null = null;
  get executingAddress() {
    return this._executingAddress;
  }

  protected _positions!: StoryPositions;

  protected _locator!: ProgramLocator;
  get locator(): ProgramLocator {
    return this._locator;
  }

  protected _sceneTracker = new SceneTracker((flow) =>
    this.isFunctionFlow(flow),
  );
  get sceneTracker() {
    return this._sceneTracker;
  }

  protected _sceneProgram?: SparkProgram;

  protected _declarationsRun = 0;
  get declarationsRun() {
    return this._declarationsRun;
  }

  protected _declarationsCarried = false;

  protected _changesSince?: {
    program: SparkProgram;
    beat?: { uri: string; line: number };
    route?: RoutePlan;
    targetWrote?: boolean;
    targetVisits?: string;
    unrepeatable?: boolean;
    scenes: Set<string>;
    unmeasured: boolean;
  };

  protected _routeTargetWrote?: boolean;
  protected _routeTargetVisits?: string;
  protected _routeUnrepeatable?: boolean;
  protected _targetWatch?: { lost: boolean };

  protected _executingLocation: ScriptLocation | null = null;

  protected _awaiting: ScriptLocation | null = null;

  protected _shownBeatOnScreen?: Instructions;

  protected _sceneSaveDue: string | null = null;

  protected _sceneEntryValues?: SaveValues;

  protected _resumeShown?: Instructions | null;

  protected _resumeStill = false;

  protected _resumeRequeued = false;

  protected _resumeImageRecords?: ImageRecords;

  protected _resumeStyleImageRecords?: StyleImageRecords;

  protected _savesSceneEntries = false;

  protected _runtimeErrorsReported = 0;
  get runtimeErrorsReported() {
    return this._runtimeErrorsReported;
  }

  protected _runtimeState: RuntimeState = new RuntimeState();
  get runtimeState() {
    return this._runtimeState;
  }

  protected _announcedStop = false;

  protected _stop: HeldStop | null = null;
  get stop(): HeldStop | null {
    return this.awaitingResume ? this._stop : null;
  }

  get awaitingResume(): boolean {
    const stop = this._stop;
    return (
      stop !== null &&
      stop.runMoves === this._run.moves &&
      stop.address === this._positions.previous()
    );
  }

  protected _ending: GameEnding | null = null;
  get ending(): GameEnding | null {
    return this._ending;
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
      this._ending ?? (this._state === "running" ? null : this._previewEnding)
    );
  }

  protected _errorEnding: { message: string; location: DocumentLocation } | null =
    null;

  protected _savedErrorEnding: {
    message: string;
    location: DocumentLocation;
  } | null = null;

  protected _stepping = false;

  protected _nextObjectVariableRef = 2000;

  protected _objectVariableRefMap = new Map<number, object>();

  protected _objectVariableOrigins = new Map<number, VariableOrigin>();

  protected _tableRecords = new WeakMap<object, string[]>();

  protected _startFrom?: {
    file: string;
    line: number;
  };
  get startFrom() {
    return this._startFrom;
  }

  protected _startBeat: "first" | "last" = "first";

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

  protected _simulateFlow?: string | null;
  get simulateFlow() {
    return this._simulateFlow;
  }
  set simulateFlow(value) {
    this._simulateFlow = value;
    this._tunnelEndsAtBase =
      value != null && this.root.startsAwayFromStart(value);
  }

  protected _playedMenus: { sources: string[]; taken: string }[] = [];

  protected _startAddress?: ProgramAddress | null;
  get startAddress() {
    return this._startAddress;
  }

  protected _lineBreakAddresses = new Set<number>();
  protected _functionBreakAddresses = new Set<number>();
  protected _breakAddresses = new Set<number>();
  protected _steppingInThroughEntry = false;
  protected _entryCode: { root: unknown; addresses: Set<number> } | null =
    null;

  protected entryCode(): Set<number> {
    const root = this.root;
    if (this._entryCode?.root !== root) {
      this._entryCode = { root, addresses: programEntryCode(root) };
    }
    return this._entryCode.addresses;
  }


  protected _dataWatches: {
    dataId: string;
    scope?: string;
    name: string;
    blockScope: Map<string, InkObject> | null;
    pointer: VariablePointerValue | null;
    pointerState: object | null;
    binding: VariableBinding | undefined;
    bindingName: string;
    last: unknown;
    written: boolean;
  }[] = [];

  protected _cellTags = new WeakMap<VariablePointerValue, string>();

  protected cellTag(cell: VariablePointerValue): string {
    let tag = this._cellTags.get(cell);
    if (tag === undefined) {
      tag = uuid(16);
      this._cellTags.set(cell, tag);
    }
    return tag;
  }

  protected _noteWrite: WriteWatch = (binding, name) => {
    for (const watch of this._dataWatches) {
      if (watch.binding === binding && watch.bindingName === name) {
        watch.written = true;
      }
    }
  };

  protected _simulation?: "none" | "simulating" | "success" | "fail";
  get simulation() {
    return this._simulation;
  }
  set simulation(value) {
    this._simulation = value;
  }

  protected _replaying = false;
  get replaying() {
    return this._replaying;
  }

  protected _routeErrors: { at: number; error: SimulationError }[] = [];

  protected _searchErrors?: SimulationError[];

  get routeErrors(): SimulationError[] {
    return this._searchErrors ?? this._routeErrors.map((e) => e.error);
  }

  searchErrors(): SimulationError[] {
    return lastSearchStats.errors.map(({ message, address }) => ({
      message,
      type: ErrorType.Error,
      location: this.getDocumentLocation(this.scriptLocationOf(address)),
    }));
  }

  protected _simulationFailure?: SimulationFailure;
  get simulationFailure() {
    return this._simulationFailure;
  }
  set simulationFailure(value) {
    this._simulationFailure = value;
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

  protected _program: SparkProgram;
  get program() {
    return this._program;
  }

  protected _definesContextRevision?: string;
  protected _definesContextBuilds = 0;
  protected _definesContextBuilt = false;
  get definesContextBuilds() {
    return this._definesContextBuilds;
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

  protected _plannedRoute: RoutePlan | null = null;
  get plannedRoute(): RoutePlan | null {
    return this._plannedRoute;
  }

  protected _previewRoute?: PreviewRoute;
  get previewRoute(): PreviewRoute | undefined {
    return this._previewRoute;
  }
  set previewRoute(value: PreviewRoute | undefined) {
    this._previewRoute = value;
  }

  protected _routePins: readonly RoutePin[] = [];
  protected _pinnedOptions?: {
    root: ProgramRoot;
    pins: readonly RoutePin[];
    value: PinnedOptions;
  };

  get routePins(): readonly RoutePin[] {
    return this._routePins;
  }
  setRoutePins(pins: readonly RoutePin[]) {
    this._routePins = pins;
  }

  get pinnedOptions(): PinnedOptions {
    const root = this.root;
    const held = this._pinnedOptions;
    if (held && held.root === root && held.pins === this._routePins) {
      return held.value;
    }
    const value = pinnedOptionsOf(this._routePins, (uri, line) =>
      root.optionAt(uri, line),
    );
    this._pinnedOptions = { root, pins: this._routePins, value };
    return value;
  }

  protected _plannedRouteChangeId?: number;

  protected _plannedRouteRoot?: ProgramRoot;

  protected _plannedRouteStepCursor: number = 0;

  protected _levelZeroWorks = new Map<string, LevelZeroWork>();

  protected _levelZeroRoot?: ProgramRoot;

  protected _levelZeroChangeId?: number;

  protected _startingValues: StartingValues = {};

  protected _startingDisplayMode: StartingDisplayMode = "textbox";

  protected _scriptLineText?: (uri: string, line: number) => string | undefined;

  protected _plannedRouteStart?: string;

  protected _startPlans = new Map<string, { plan: StartPlan; json: string }>();

  protected _startPlansRoot?: ProgramRoot | null;

  protected _plannedRouteStepMap: Map<string, number> | null = null;

  protected _checkpointStepCursors: (number | undefined)[] = [];

  protected _shownBeat?: Instructions;

  protected _beatStartInterpreter: unknown = null;

  protected _checkpointShownBeats: (Instructions | undefined)[] = [];

  protected _checkpointDecisionsTaken: (number | undefined)[] = [];

  protected _routeSimulator: RouteSimulator | null = null;

  protected _routeTargetShows?: boolean;
  protected _routeTargetEnding: GameEnding | null = null;
  protected _routeTargetTunnelEnds = false;
  get routeTargetShows() {
    return this._routeTargetShows;
  }
  get routeTargetEnding(): GameEnding | null {
    return this._routeTargetEnding;
  }

  protected _checkpoints!: CheckpointStore;
  get checkpoints() {
    return this._checkpoints;
  }

  protected _checkpointByteBudget = CHECKPOINT_BYTE_BUDGET;

  protected _run = new RunRecord();

  protected _rolls = 0;

  protected _rollsDrawing = 0;

  protected _version = "";
  protected _saveHistory = 16;
  protected _rewindBeats = 128;

  get programStory(): ProgramStory {
    return this._vm.story;
  }

  protected get root(): ProgramRoot {
    return this._program.chunks!;
  }

  constructor(
    options: { program: SparkProgram } & GameConfiguration &
      SystemConfiguration & {
        modules?: {
          [name in keyof T]: abstract new (...args: any) => T[name];
        };
      },
  ) {
    this._version = options.version ?? "";
    this._saveHistory = options.saveHistory ?? 16;
    this._rewindBeats = options.rewindBeats ?? 128;
    this._host = this.storyHost(options.progress);
    this._program = this.updateProgram(options.program);
    this.watchDirectRuns();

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

    this._executingAddress = null;
    this._executingLocation = null;

    this.updateBreakpointsMap(options?.breakpoints ?? []);
    this._startingValues = options?.startingValues ?? {};
    this._startingDisplayMode = options?.startingDisplayMode ?? "textbox";
    this._savesSceneEntries = options?.savesSceneEntries ?? false;
    this.updateFunctionBreakpointsMap(options?.functionBreakpoints ?? []);
    this.updateDataBreakpointsMap(options?.dataBreakpoints ?? []);

    if (options?.executionStepLimit != null) {
      this._executionStepLimit = options.executionStepLimit;
    }
    this._executionStepsRemaining = this._executionStepLimit;

    this._checkpoints = new CheckpointStore(
      {
        captureBeat: (kind) => this._vm.captureBeat(kind),
        releaseSnapshot: (snapshot) => this._vm.releaseSnapshot(snapshot),
        snapshotNeeds: (snapshot) => this._vm.snapshotNeeds(snapshot),
        snapshotsSize: (snapshots) => this._vm.snapshotsSize(snapshots),
        saveWithoutStory: () => this.buildSave(true, false),
        saveOf: (snapshot) => {
          const saved = this._vm.toSaveAt(snapshot, this._version, "beat");
          return saved.ok ? saved.save : null;
        },
        durableExecuted: (executed) => this.durableExecuted(executed),
        snapshotRuntime: () => this._runtimeState.snapshotFull(),
        drainRuntime: () => this._runtimeState.drainDeltas(),
      },
      { baseInterval: options?.checkpointBaseInterval ?? 50 },
    );
    this._checkpointByteBudget =
      options?.checkpointByteBudget ?? CHECKPOINT_BYTE_BUDGET;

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
        log: options?.log,
        fetch: options?.fetch,
        resolve: options?.resolve,
        requestFrame: options?.requestFrame,
        composeBeats: options?.composeBeats,
      },
    };

    this.assignContextChannels();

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
    this.cancelPreview();
    this._awaiting = null;
    const before = this._program;
    this._program = program;
    const chunks = program.chunks;
    if (!chunks) {
      throw new Error(
        "Program must be successfully compiled before it can be run",
      );
    }
    this._scripts = Object.keys(this._program.scripts);
    this._locator = rootLocator(chunks);
    let declared: readonly Diagnostic[] = [];
    if (this._vm) {
      const set = this._vm.setProgramRoot(chunks, {
        initializersChanged: !Game.initializersKept(before, program),
      });
      declared = set.diagnostics;
      this._seed = undefined;
      this.loseTargetWatch();
      this._declarationsCarried = set.declarations === "carried";
      if (set.declarations === "rerun") {
        this._declarationsRun += 1;
      } else if (before?.chunks) {
        carryStoreListing(
          before.chunks,
          chunks,
          before.storeTypes,
          program.storeTypes,
        );
      }
    } else {
      const created = createStoryVm(chunks, this._host, {
        saveHistory: this._saveHistory,
        rewindBeats: this._rewindBeats,
        processEscapes: false,
        collapseWhitespace: false,
      });
      Game.refuseDeclared(created.diagnostics);
      this._vm = created.vm;
      this._declarationsRun += 1;
    }
    this._vm.trackChanges(program.sparkle?.layouts ? "on" : "off");
    this._storyEnded = null;
    this.noteChangedFlows(before, program);
    this._positions = storyPositions(this._vm, chunks);
    this.hookDirectStoryRuns(this._vm.story);
    this.reportDiagnostics(declared);
    this.resolveBreakpoints();
    if (this._moduleNames && this._moduleNames.length > 0) {
      this.assignContextChannels();
      for (const moduleName of this._moduleNames) {
        this._modules[moduleName]?.onProgramUpdate();
      }
      this._previewedAddress = undefined;
    }
    return this._program;
  }

  protected beginChangesSince(): void {
    const previewing = this._context.system.previewing;
    this._changesSince = {
      program: this._program,
      beat:
        typeof previewing === "number" ? this.beatStart(previewing) : undefined,
      route: this.routeOfProgram(),
      targetWrote: this._routeTargetWrote,
      targetVisits: this._routeTargetVisits,
      unrepeatable: this._routeUnrepeatable,
      scenes: new Set(),
      unmeasured: false,
    };
  }

  protected watchTargetWrites(): void {
    if (this._targetWatch) {
      return;
    }
    this._targetWatch = { lost: false };
    this._vm.trackWrites("off");
    this._vm.trackWrites("on");
  }

  protected loseTargetWatch(): void {
    if (this._targetWatch) {
      this._targetWatch.lost = true;
    }
  }

  protected endTargetWatch(): void {
    const watch = this._targetWatch;
    if (!watch) {
      return;
    }
    this._targetWatch = undefined;
    const summary = this._vm.takeWriteSummary();
    this._vm.trackWrites("off");
    this._routeTargetVisits = watch.lost ? undefined : summary.visits.join(",");
    this._routeTargetWrote = watch.lost
      ? undefined
      : summary.globals.length > 0 ||
        summary.tables.length > 0 ||
        summary.captures > 0 ||
        summary.random;
  }

  protected routeOfProgram(): RoutePlan | undefined {
    const route = this._plannedRoute;
    return route &&
      this._plannedRouteRoot === this.root &&
      this._simulation === "success"
      ? route
      : undefined;
  }

  protected static sameRouteToBeat(before: RoutePlan, route: RoutePlan): boolean {
    const a = before.steps;
    const b = route.steps;
    if (before.from !== route.from || a.length !== b.length || b.length === 0) {
      return false;
    }
    for (let i = 0; i < b.length - 1; i += 1) {
      if (a[i]!.address !== b[i]!.address || a[i]!.decision !== b[i]!.decision) {
        return false;
      }
    }
    return true;
  }

  protected beatStart(
    address: ProgramAddress,
  ): { uri: string; line: number } | undefined {
    const at = this.locator.locationOf(address);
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
  }

  protected settleSceneMap(cursor: ProgramAddress | null | undefined): void {
    const before = this._sceneProgram;
    if (before === this._program) {
      return;
    }
    this._sceneProgram = this._program;
    if (before && this.sceneMapChanged(before, cursor)) {
      this._sceneTracker.reset();
      this.module.assets?.onSceneMapChanged();
    }
  }

  protected sceneMapChanged(
    before: SparkProgram,
    cursor: ProgramAddress | null | undefined,
  ): boolean {
    const a = before.sceneAssets ?? {};
    const b = this._program.sceneAssets ?? {};
    if (a === b) {
      return false;
    }
    const same = (x: readonly string[] = [], y: readonly string[] = []) =>
      x === y || (x.length === y.length && x.every((v, i) => v === y[i]));
    const flows = Object.keys(b);
    if (flows.length !== Object.keys(a).length) {
      return true;
    }
    const cursorFlow = cursor != null ? this.sceneOf(cursor) : null;
    for (const flow of flows) {
      const x = a[flow];
      const y = b[flow];
      if (!x || !y) {
        return true;
      }
      if (x === y) {
        continue;
      }
      if (
        x.kind !== y.kind ||
        !same(x.successors, y.successors) ||
        !same(x.calls, y.calls) ||
        Boolean(x.dynamic) !== Boolean(y.dynamic) ||
        !same(x.dynamicBases, y.dynamicBases) ||
        x.beats.length !== y.beats.length
      ) {
        return true;
      }
      const skip =
        flow === cursorFlow && cursor != null
          ? beatIndexIn(y.beats, this.locator, cursor)
          : -1;
      for (let i = 0; i < y.beats.length; i += 1) {
        const p = x.beats[i]!;
        const q = y.beats[i]!;
        if (i === skip || p === q) {
          continue;
        }
        if (
          !same(p.image, q.image) ||
          !same(p.audio, q.audio) ||
          !same(p.layouts, q.layouts) ||
          !same(p.loads, q.loads)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  protected assignContextChannels() {
    const assignChannel = (src?: { [type: string]: any }) => {
      if (src) {
        for (const [type, structs] of Object.entries(src)) {
          this._context[type] = structs;
        }
      }
    };
    this.assignRuntimeDefines();
    assignChannel(this._program.assets);
    if (this._program.layouts) {
      this._context["layout"] = this._program.layouts;
    }
    if (this._program.screens) {
      this._context["screen"] = this._program.screens;
    }
    if (this._program.components) {
      this._context["component"] = this._program.components;
    }
    if (this._program.styles) {
      this._context["style"] = this._program.styles;
    }
  }

  protected assignRuntimeDefines() {
    const revision = this._program?.contextRevision;
    if (revision !== undefined && revision === this._definesContextRevision) {
      return;
    }
    if (this._declarationsCarried && this._definesContextBuilt) {
      this._definesContextRevision = revision;
      return;
    }
    const defines = this._vm.defines();
    if (defines.length === 0) {
      return;
    }
    const runtime = buildDefinesContext(defines);
    if (!runtime["synth"] && !runtime["character"] && !runtime["color"]) {
      console.warn(
        "spark-engine: the runtime story carries no builtin defines — was the program compiled without `seedBuiltinsIntoStory`? Builtin types (colors, synths, typewriters, …) will be missing from the game context.",
      );
    }
    for (const [type, structs] of Object.entries(runtime)) {
      this._context[type] = structs;
    }
    this._definesContextRevision = revision;
    this._definesContextBuilds++;
    this._definesContextBuilt = true;
  }

  protected static refuseDeclared(diagnostics: readonly Diagnostic[]): void {
    const first = diagnostics[0];
    if (first) {
      throw new Error(first.message);
    }
  }

  protected static initializersKept(
    before: SparkProgram | undefined,
    program: SparkProgram,
  ): boolean {
    const changes = program.changes;
    return Boolean(
      before &&
        changes?.chunks &&
        !changes.chunks.initializers &&
        changes.since !== undefined &&
        changes.since === before.changes?.id,
    );
  }

  protected storyHost(progress: SystemConfiguration["progress"]): Host {
    return {
      log: (_level, text) => this.log(text, "info"),
      unixTime: () => Date.now() / 1000,
      clock: () => performance.now() / 1000,
      localOffset: (unixTime) =>
        -new Date(unixTime * 1000).getTimezoneOffset() * 60,
      progress: (at) => progress?.(this, at),
    };
  }

  protected hookDirectStoryRuns(story: ProgramStory): void {
    story.onEvaluateCondition = (value) => {
      this._runtimeState.recordCondition(value);
    };
    story.onError = (message, type, _source, raised) => {
      this.Error(
        raised?.message ?? message,
        type === InkErrorType.Warning ? ErrorType.Warning : ErrorType.Error,
        this.scriptLocationOf(raised?.address ?? this._positions.previous()) ??
          this._executingLocation,
      );
    };
  }

  protected recordingStoryChoices<T>(work: () => T): T {
    const story = this.story;
    story.onMakeChoice = (choice) => {
      const menu = story.currentChoices.map((option) => ({
        text: option.text,
        address: Number(option.sourcePath),
      }));
      this.noteChoiceTaken(menu, story.currentChoices.indexOf(choice));
    };
    try {
      return work();
    } finally {
      story.onMakeChoice = null;
    }
  }

  protected noteChoiceTaken(
    menu: readonly Pick<Choice, "text" | "address">[],
    index: number,
  ): void {
    this._runtimeState.recordChoice(
      menu.map((choice) => choice.text),
      index,
    );
    this.module.ui.page.choose(index);
    if (this._simulation !== "simulating") {
      this._playedMenus.push({
        sources: menu.map((choice) => String(choice.address)),
        taken: String(menu[index]?.address),
      });
    }
  }

  simulate() {
    this._simulation = "simulating";
    this._simulationFailure = undefined;
    if (this._startAddress != null) {
      const to = this._startAddress;
      const budget = {
        callerResetsStory: true,
        startPlans: this.startPlans,
        pins: this.pinnedOptions,
      };
      let route = null;
      for (const from of this.routeStartsOf(to)) {
        route = this.searchRoute(from, to, budget);
        if (route || lastSearchStats.endReason !== "exhausted") {
          break;
        }
      }
      if (route) {
        this.simulateRoute(route, 0);
      } else {
        this._simulation = "fail";
        this.simulateFlow = this.jumpStartOf(to);
        this._simulationFailure = this.describeFailedRouteSearch(to);
        this._searchErrors = this.searchErrors();
      }
    } else {
      this._simulation = "fail";
      this._simulationFailure = this.describeFailedRouteSearch(
        this._startAddress,
      );
    }
  }

  describeFailedRouteSearch(
    to: ProgramAddress | null | undefined,
  ): SimulationFailure {
    if (to == null || this._locator.locationOf(to) === undefined) {
      return "unroutable";
    }
    if (lastSearchStats.endReason === "exhausted") {
      return "exhausted";
    }
    if (lastSearchStats.endReason === "errored") {
      return "errored";
    }
    return "timeout";
  }

  supports(name: string): boolean {
    return Boolean(this._modules[name]);
  }

  isFunctionFlow(flow: string): boolean {
    const kind = this._program?.sceneAssets?.[flow]?.kind;
    if (kind) {
      return kind === "function";
    }
    return (
      Boolean(this._program?.functionLocations?.[flow]) ||
      flow.startsWith("__")
    );
  }

  sceneOf(address: ProgramAddress | null | undefined): string | null {
    return address == null
      ? null
      : (this._locator.sceneAt(address) ?? null);
  }

  routeStartOf(address: ProgramAddress): string {
    return this.sceneOf(address) ?? START_FLOW_NAME;
  }

  routeStartsOf(address: ProgramAddress): string[] {
    const scene = this.routeStartOf(address);
    const branch = this.root.branchAt(address);
    return branch === undefined || branch === scene ? [scene] : [scene, branch];
  }

  jumpStartOf(address: ProgramAddress): string {
    return this.routeStartsOf(address).at(-1)!;
  }

  get startingValues(): StartingValues {
    return this._startingValues;
  }

  setStartingValues(values: StartingValues): boolean {
    if (JSON.stringify(values) === JSON.stringify(this._startingValues)) {
      return false;
    }
    this._startingValues = values;
    this._startPlans.clear();
    return true;
  }

  get startingDisplayMode(): StartingDisplayMode {
    return this._startingDisplayMode;
  }

  setStartingDisplayMode(mode: StartingDisplayMode): boolean {
    if (mode === this._startingDisplayMode) {
      return false;
    }
    this._startingDisplayMode = mode;
    const shown = this._shownBeatOnScreen;
    if (
      this.showStartingDisplayMode() &&
      shown &&
      this._coordinator &&
      !this._context.system.previewing
    ) {
      const replaced = this._coordinator;
      const before = replaced.imageRecordsBefore;
      const carried = replaced.styleImageRecordsAfter;
      const kept = replaced.presented
        ? this.module.ui.styleImageRecords()
        : carried && this.module.ui.withStyleReports(carried);
      if (before && replaced.presented) {
        this.module.ui.restoreImageRecords(before);
      }
      this._coordinator = new Coordinator(this, shown, {
        settled: "restored",
        imageRecordsBefore: before,
        styleImageRecordsAfter: kept,
      });
    }
    const ending = this.shownEnding;
    if (ending) {
      this.showEndingOnPage(ending.kind);
    }
    return true;
  }

  protected showStartingDisplayMode(): boolean {
    const ui = this.module.ui;
    const mode = this._startingDisplayMode;
    const shownMode = ui.displayMode;
    if (!ui.initialLayoutsOpened || shownMode === mode) {
      return false;
    }
    ui.displayMode = mode;
    const before = initialLayouts(this, shownMode);
    const after = initialLayouts(this, mode);
    const open = ui.openedLayoutsAfter([]);
    const closedScreens = ui.screensClosedAfter([]);
    const isOpen = (name: string) =>
      open.includes(name) || (ui.isScreen(name) && !closedScreens.includes(name));
    const closing = before.filter((name) => !after.includes(name));
    if (closing.some((name) => !isOpen(name))) {
      return false;
    }
    const opening = after.filter(
      (name) => !before.includes(name) && !isOpen(name),
    );
    if (closing.length === 0 && opening.length === 0) {
      return false;
    }
    ui.composeWait(
      ui.applyLayoutInstructions(
        [
          ...closing.map((name) => ({ control: "close" as const, name })),
          ...(opening.includes(TEXTSTREAM_LAYOUT) && menuLeavesWithItsLayout(this)
            ? [{ control: "close" as const, name: MENU_LAYOUT, auto: true as const }]
            : []),
          ...opening.map((name) => ({ control: "open" as const, name })),
        ],
        true,
      ),
    );
    return true;
  }

  set scriptLineText(lineText: (uri: string, line: number) => string | undefined) {
    this._scriptLineText = lineText;
  }

  protected startingValueSource(): StartingValueSource {
    const uris = Object.keys(this._program.scripts ?? {});
    const flows: { name: string; uri: string; line: number }[] = [];
    for (const locations of [
      this._program.sceneLocations,
      this._program.branchLocations,
      this._program.labelLocations,
    ]) {
      for (const [name, location] of Object.entries(locations ?? {})) {
        const uri = uris[location[0]];
        if (uri !== undefined) {
          flows.push({ name, uri, line: location[1] });
        }
      }
    }
    return {
      uris,
      flows,
      lineText: (uri, line) => this._scriptLineText?.(uri, line),
      storeTypes: this._program.storeTypes,
    };
  }

  startPlan(from: string): StartPlan {
    return this.keptStartPlan(from).plan;
  }

  protected keptStartPlan(from: string): { plan: StartPlan; json: string } {
    const root = this.root;
    if (this._startPlansRoot !== root) {
      this._startPlans.clear();
      this._startPlansRoot = root;
    }
    let kept = this._startPlans.get(from);
    if (!kept) {
      const plan = startPlanOf(
        this.story,
        from,
        this.startingValueSource(),
        ownEntry(this._startingValues, from),
      );
      kept = { plan, json: startPlanKey(plan) };
      this._startPlans.set(from, kept);
    }
    return kept;
  }

  readonly startPlans = (from: string): StartPlan => this.startPlan(from);

  startingValueListing(from: string): StartingValueListing {
    return startingValueListing(this.story, from, this.startingValueSource());
  }

  protected callStackScenes(): string[] {
    const scenes: string[] = [];
    for (const address of this._positions.stack()) {
      const scene = this.sceneOf(address);
      if (scene) {
        scenes.push(scene);
      }
    }
    return scenes;
  }

  observeScene(address: ProgramAddress | null | undefined): void {
    this.observeSceneAt(address, this.sceneOf(address));
  }

  protected observeStanding(): void {
    const address = this._positions.current();
    this.observeSceneAt(
      address,
      this.sceneOf(address) ?? this._positions.scene() ?? null,
    );
  }

  protected observeSceneAt(
    address: ProgramAddress | null | undefined,
    scene: string | null,
  ): void {
    if (this._destroyed || this._simulation === "simulating") {
      return;
    }
    this.settleSceneMap(address);
    if (
      scene === this._sceneTracker.current ||
      (scene && this.isFunctionFlow(scene))
    ) {
      return;
    }
    const transition = this._sceneTracker.observe(
      scene,
      this.callStackScenes(),
    );
    if (transition) {
      for (const k of this._moduleNames) {
        this._modules[k]?.onEnterScene(
          transition.scene,
          transition.previous,
          transition.stack,
        );
      }
      if (
        this._savesSceneEntries &&
        this._state === "running" &&
        !this._context.system.previewing
      ) {
        this.noteSceneEntry(transition.scene);
      }
    }
  }

  protected noteSceneEntry(scene: string | null): void {
    this._sceneSaveDue = scene;
    this._sceneEntryValues =
      scene !== null ? this.formKeyedStoryValues() : undefined;
  }

  async connect(send: (message: Message, transfer?: ArrayBuffer[]) => void) {
    this.cancelPreview();
    this._shownChoices = [];
    this.beginChangesSince();
    this._connection.connectOutput(send);
    const epoch = this._connection.beginEpoch();
    const previewing = this._context.system.previewing;
    if (typeof previewing === "number") {
      this.observeScene(previewing);
    } else {
      this.observeStanding();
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
    this.module.ui.markRestored();
  }

  async redisplay(send: (message: Message, transfer?: ArrayBuffer[]) => void) {
    this.cancelPreview();
    this.beginChangesSince();
    this._connection.connectOutput(send);
    const epoch = this._connection.beginEpoch();
    const previewing = this._context.system.previewing;
    if (typeof previewing === "number") {
      this.observeScene(previewing);
    } else {
      this.observeStanding();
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
    const route = this.routeOfProgram();
    if (
      !since ||
      since.program !== ui.standing?.program ||
      !beat ||
      !since.beat ||
      since.beat.uri !== beat.uri ||
      since.beat.line !== beat.line ||
      !since.route ||
      !route ||
      !Game.sameRouteToBeat(since.route, route)
    ) {
      return "checkpoint";
    }
    if (
      since.unrepeatable !== false ||
      this._routeUnrepeatable !== false ||
      since.targetWrote !== false ||
      this._routeTargetWrote !== false ||
      since.targetVisits === undefined ||
      since.targetVisits !== this._routeTargetVisits
    ) {
      return "checkpoint";
    }
    const cursorScene = this.sceneOf(cursor) ?? "";
    if (
      since.unmeasured ||
      [...since.scenes].some((scene) => scene !== cursorScene)
    ) {
      return "flows";
    }
    const before = this._sceneProgram;
    if (!before || this.sceneMapChanged(before, cursor)) {
      return "scenes";
    }
    return null;
  }

  setStartFrom(
    startFrom: { file: string; line: number; address?: ProgramAddress },
    beat: "first" | "last" = "first",
  ) {
    this._startFrom = startFrom;
    this._startBeat = beat;
    this._startAddress =
      startFrom.address ??
      this.locator.addressAt(startFrom.file, startFrom.line, { beat }) ??
      TOP_LEVEL_START;
    const trueLocation = this.locator.locationOf(this._startAddress);
    if (trueLocation) {
      this._startFrom = { file: trueLocation.uri, line: trueLocation.startLine };
      return this._startFrom;
    }
    return null;
  }

  possibleBreakpointLines(search: {
    uri: string;
    range: { start: { line: number }; end: { line: number } };
  }): number[] {
    return programBreakpointLines(this.root, search);
  }

  setBreakpoints(breakpoints: { file: string; line: number }[]) {
    return this.updateBreakpointsMap(breakpoints);
  }

  setFunctionBreakpoints(functionBreakpoints: { name: string }[]) {
    return this.updateFunctionBreakpointsMap(functionBreakpoints);
  }

  setDataBreakpoints(dataBreakpoints: { dataId: string }[]) {
    return this.updateDataBreakpointsMap(dataBreakpoints);
  }

  protected _requestedBreakpoints: {
    lines: { file: string; line: number }[];
    functions: { name: string }[];
    data: { dataId: string }[];
  } = { lines: [], functions: [], data: [] };

  protected resolveBreakpoints() {
    this.updateBreakpointsMap(this._requestedBreakpoints.lines);
    this.updateFunctionBreakpointsMap(this._requestedBreakpoints.functions);
    this.updateDataBreakpointsMap(this._requestedBreakpoints.data);
  }

  protected joinBreakAddresses() {
    this._breakAddresses = new Set([
      ...this._lineBreakAddresses,
      ...this._functionBreakAddresses,
    ]);
  }

  protected locateWatch(
    program: ProgramStory,
    watch: (typeof this._dataWatches)[number],
  ) {
    const variablesState = program.state.variablesState;
    watch.written = false;
    if (watch.scope === undefined) {
      watch.binding = null;
      watch.bindingName = watch.name;
      watch.last =
        variablesState.GetGlobalVariableValue(watch.name) ?? undefined;
      return;
    }
    const callStack = program.state.callStack;
    const frames =
      program.debugFrames(callStack.currentThread.threadIndex) ?? [];
    const named = frames.filter((frame) => frame.scope === watch.scope);
    const held = watch.blockScope;
    let scope: Map<string, InkObject> | null = null;
    if (
      held &&
      held.has(watch.name) &&
      named.some((frame) => frame.element.temporaryScopes.includes(held))
    ) {
      scope = held;
    } else {
      const scopes = named.at(-1)?.element.temporaryScopes ?? [];
      for (let s = scopes.length - 1; s >= 0 && !scope; s -= 1) {
        if (scopes[s]!.has(watch.name)) {
          scope = scopes[s]!;
        }
      }
    }
    watch.blockScope = scope;
    if (scope) {
      const bound = scope.get(watch.name);
      watch.pointer = bound instanceof VariablePointerValue ? bound : null;
      watch.pointerState = variablesState;
    } else if (!watch.pointer || watch.pointerState !== variablesState) {
      watch.pointer = null;
      watch.binding = undefined;
      watch.bindingName = watch.name;
      watch.last = undefined;
      return;
    }
    const { binding, name } = scope
      ? variablesState.BindingOf(scope, watch.name)
      : variablesState.BindingThrough(watch.pointer!);
    watch.binding = binding;
    watch.bindingName = name;
    watch.last = this.valueAtBinding(program, binding, name);
  }

  protected valueAtBinding(
    program: ProgramStory,
    binding: VariableBinding,
    name: string,
  ): unknown {
    if (binding === null) {
      return (
        program.state.variablesState.GetGlobalVariableValue(name) ?? undefined
      );
    }
    if (binding instanceof VariablePointerValue) {
      return binding.closedValue ?? undefined;
    }
    return binding.get(name);
  }

  protected noticingWatchedWrites<T>(work: () => T): T {
    if (this._dataWatches.length === 0) {
      return work();
    }
    const variables = this.story.state.variablesState;
    const watching = variables.writeWatch;
    variables.writeWatch = (binding, name) => {
      watching?.(binding, name);
      this._noteWrite(binding, name);
    };
    try {
      return work();
    } finally {
      variables.writeWatch = watching;
    }
  }

  protected refreshDataWatches() {
    const program = this.programStory;
    for (const watch of this._dataWatches) {
      this.locateWatch(program, watch);
    }
  }

  protected dataWatchesChanged(): boolean {
    const program = this.programStory;
    let changed = false;
    for (const watch of this._dataWatches) {
      if (
        watch.written &&
        watch.binding !== undefined &&
        this.valueAtBinding(program, watch.binding, watch.bindingName) !==
          watch.last
      ) {
        changed = true;
      }
      this.locateWatch(program, watch);
    }
    return changed;
  }

  protected programBreakpoint(
    address: number | undefined,
    message: string,
  ): Breakpoint {
    const location =
      address === undefined ? undefined : this.locator.locationOf(address);
    if (!location) {
      return { verified: false, reason: "failed", message };
    }
    return {
      verified: true,
      location: {
        uri: location.uri,
        range: {
          start: { line: location.startLine, character: 0 },
          end: { line: location.startLine, character: 0 },
        },
      },
    };
  }

  protected firstInSource(addresses: number[]): number | undefined {
    let first: number | undefined;
    let key: [number, number, number] | undefined;
    for (const address of addresses) {
      const location = this.locator.locationOf(address);
      if (!location) {
        continue;
      }
      const at: [number, number, number] = [
        this._scripts.indexOf(location.uri),
        location.startLine,
        location.startColumn,
      ];
      if (
        !key ||
        at[0] < key[0] ||
        (at[0] === key[0] &&
          (at[1] < key[1] || (at[1] === key[1] && at[2] < key[2])))
      ) {
        first = address;
        key = at;
      }
    }
    return first;
  }

  protected updateBreakpointsMap(
    breakpoints: { file: string; line: number }[],
  ) {
    this._requestedBreakpoints.lines = breakpoints;
    const program = this.programStory;
    this._lineBreakAddresses = new Set();
    const actual = breakpoints.map((b) => {
      const address = program.root.addressAt(b.file, b.line, {
        functions: true,
      });
      const at =
        address === undefined
          ? undefined
          : program.root.position(chunkOfAddress(address));
      if (at && !runsAfterReset(program.root, at.sequence)) {
        return this.programBreakpoint(
          undefined,
          "A declaration runs before the story starts",
        );
      }
      if (address !== undefined) {
        this._lineBreakAddresses.add(address);
      }
      return this.programBreakpoint(
        address,
        "No statement to stop at here.",
      );
    });
    this.joinBreakAddresses();
    return actual;
  }

  protected updateFunctionBreakpointsMap(
    functionBreakpoints: { name: string }[],
  ) {
    this._requestedBreakpoints.functions = functionBreakpoints;
    const program = this.programStory;
    this._functionBreakAddresses = new Set();
    const actual = functionBreakpoints.map((b) => {
      const declared = this._program.functionLocations?.[b.name];
      const address = programFunctionAddress(
        program.root,
        b.name,
        declared && this._scripts[declared[0]] !== undefined
          ? {
              uri: this._scripts[declared[0]]!,
              line: declared[1],
              column: declared[2],
            }
          : undefined,
      );
      if (address !== undefined) {
        this._functionBreakAddresses.add(address);
      }
      return this.programBreakpoint(
        address,
        "No instruction found at the breakpoint",
      );
    });
    this.joinBreakAddresses();
    return actual;
  }

  protected updateDataBreakpointsMap(dataBreakpoints: { dataId: string }[]) {
    this._requestedBreakpoints.data = dataBreakpoints;
    const program = this.programStory;
    const watches: typeof this._dataWatches = [];
    const actual = dataBreakpoints.map((b) => {
      const dot = b.dataId.lastIndexOf(".");
      const scope = dot < 0 ? undefined : b.dataId.slice(0, dot);
      const name = dot < 0 ? b.dataId : b.dataId.slice(dot + 1);
      const { assignments, declarations } = programAssignmentAddresses(
        program.root,
        b.dataId,
        (symbol, isFunction) =>
          isFunction
            ? program.root.labelOf(symbol)
            : program.flowName(symbol),
      );
      const exists =
        scope === undefined
          ? program.state.variablesState.globalEntries.has(name)
          : assignments.length > 0 || declarations.length > 0;
      if (!exists) {
        return this.programBreakpoint(
          undefined,
          "No variable found at the breakpoint",
        );
      }
      watches.push({
        dataId: b.dataId,
        scope,
        name,
        blockScope: null,
        pointer: null,
        pointerState: null,
        binding: undefined,
        bindingName: name,
        last: undefined,
        written: false,
      });
      const first =
        scope === undefined
          ? (this.firstInSource(declarations) ??
            this.firstInSource(assignments))
          : (this.firstInSource(assignments) ??
            this.firstInSource(declarations));
      return first === undefined
        ? { verified: true }
        : this.programBreakpoint(first, "No variable found at the breakpoint");
    });
    this._dataWatches = watches;
    this.refreshDataWatches();
    this.joinBreakAddresses();
    return actual;
  }

  static planRoute(
    story: ProgramStory,
    program: SparkProgram,
    from: string,
    to: ProgramAddress,
    budget?: Pick<
      SearchOptions,
      | "maxSteps"
      | "maxNodes"
      | "searchTimeout"
      | "callerResetsStory"
      | "resumeFrom"
      | "levelZeroStore"
      | "pins"
    > & RouteStarts,
  ) {
    const { startPlans, ...rest } = budget ?? {};
    return planRoute(story, from, to, {
      ...rest,
      start: startPlans?.(from),
      functions: Object.keys(program.functionLocations || {}),
      stayWithinKnot: true,
    });
  }

  searchRoute(
    from: string,
    to: ProgramAddress,
    budget?: Parameters<typeof Game.planRoute>[4],
  ): RoutePlan | null {
    return Game.planRoute(this.story, this._program, from, to, budget);
  }

  protected static readonly _directlyRun = new Set<WeakRef<Game<any>>>();

  protected static readonly noticeDirectRun = (running: WatchedStory): void => {
    for (const ref of Game._directlyRun) {
      const game = ref.deref();
      if (!game) {
        Game._directlyRun.delete(ref);
      } else if (game.story === running) {
        const at = (running as ProgramStory).currentAddress;
        game._host.progress(at >= 0 ? at : null);
        return;
      }
    }
  };

  protected _directRunRef?: WeakRef<Game<any>>;

  protected watchDirectRuns(): void {
    this._directRunRef = new WeakRef(this);
    Game._directlyRun.add(this._directRunRef);
    executionWatch.listener = Game.noticeDirectRun;
  }

  protected unwatchDirectRuns(): void {
    if (this._directRunRef) {
      Game._directlyRun.delete(this._directRunRef);
    }
    if (
      Game._directlyRun.size === 0 &&
      executionWatch.listener === Game.noticeDirectRun
    ) {
      executionWatch.listener = null;
    }
  }

  getCheckpoint(
    seq: string,
    expected?: {
      address?: ProgramAddress;
      index?: number;
      maxCheckpoint?: number;
    },
  ) {
    const index = this.stepCheckpoint(seq, expected);
    return index === null ? null : this._checkpoints.getJson(index);
  }

  protected stepCheckpoint(
    seq: string,
    expected?: {
      address?: ProgramAddress;
      index?: number;
      maxCheckpoint?: number;
    },
  ): number | null {
    if (this._plannedRoute) {
      const steps = this._plannedRoute.steps;
      let stepIndex: number | undefined;
      if (expected?.index != null) {
        stepIndex =
          steps[expected.index]?.seq === seq ? expected.index : undefined;
      } else {
        if (!this._plannedRouteStepMap) {
          this._plannedRouteStepMap = new Map();
          for (let i = 0; i < steps.length; i++) {
            this._plannedRouteStepMap.set(steps[i]!.seq, i);
          }
        }
        stepIndex = this._plannedRouteStepMap.get(seq);
      }
      if (stepIndex != null) {
        const step = this._plannedRoute.steps[stepIndex];
        if (step) {
          if (expected?.address != null && step.address !== expected.address) {
            return null;
          }
          if (step.checkpoint != null) {
            if (
              expected?.maxCheckpoint != null &&
              step.checkpoint > expected.maxCheckpoint
            ) {
              return null;
            }
            const snapshot = this._checkpoints.snapshotOf(step.checkpoint);
            return snapshot !== undefined && this._vm.canSaveAt(snapshot)
              ? step.checkpoint
              : null;
          }
        }
      }
    }
    return null;
  }

  protected simulateRoute(
    route: RoutePlan,
    fromStep = 0,
    fromCheckpointOverride?: number,
  ): void {
    this._simulationFailure = undefined;
    this._searchErrors = undefined;
    const startStep = route.steps[fromStep];
    const fromCheckpoint = fromCheckpointOverride ?? startStep?.checkpoint ?? -1;
    const fromDecision =
      this._checkpointDecisionsTaken[fromCheckpoint] ?? startStep?.decision ?? 0;
    this._checkpoints.truncate(fromCheckpoint + 1);
    this._checkpointStepCursors.length = fromCheckpoint + 1;
    this._checkpointShownBeats.length = fromCheckpoint + 1;
    this._checkpointDecisionsTaken.length = fromCheckpoint + 1;
    this._routeTargetShows = undefined;
    this._routeTargetEnding = null;
    this._routeTargetTunnelEnds = false;
    this._tunnelEndedAt = null;
    this._routeErrors = this._routeErrors.filter(
      (e) => e.at <= fromCheckpoint,
    );
    this._plannedRoute = route;
    this._plannedRouteChangeId = this._program.changes?.id;
    this._plannedRouteRoot = this.root;
    this._plannedRouteStart = this.keptStartPlan(route.from).json;
    this.simulateFlow = route.from;
    this._startAddress = route.to;
    this._routeSimulator = buildRouteSimulator(route.decisions, fromDecision);
    this._plannedRouteStepMap = null;
    this._plannedRouteStepCursor = fromStep;
    this._routeTargetWrote = undefined;
    this._routeTargetVisits = undefined;
    this._routeUnrepeatable = undefined;
    const drawn = storyDraws.count;
    const read = ambientReads.count;

    const previewing = this._context.system.previewing;
    this._context.system.previewing = undefined;
    let unrepeatable: boolean | undefined;
    try {
      this._replaying = true;
      this._context.system.simulating = route.from;
      for (const k of this._moduleNames) {
        this._modules[k]?.onReplay();
      }
      this.replayRoute(route, fromCheckpoint);
      unrepeatable = storyDraws.count !== drawn || ambientReads.count !== read;
      this.noteRouteTarget();
    } finally {
      if (this._simulation === "simulating") {
        this._simulation = "fail";
        this._simulationFailure = "diverged";
      }
      if (this._targetWatch) {
        this.endTargetWatch();
        this._routeTargetWrote = undefined;
        this._routeTargetVisits = undefined;
      }
      this._routeUnrepeatable =
        unrepeatable ??
        (storyDraws.count !== drawn || ambientReads.count !== read);
      this._replaying = false;
      this._context.system.simulating = undefined;
      this._context.system.previewing = previewing;
      for (const k of this._moduleNames) {
        this._modules[k]?.onReplayEnd();
      }
    }
  }

  protected noteRouteTarget(): void {
    if (this._simulation !== "success") {
      return;
    }
    const ended = this._tunnelEndedAt;
    this._routeTargetTunnelEnds =
      ended !== null &&
      this._startAddress != null &&
      chunkOfAddress(ended) === chunkOfAddress(this._startAddress);
    this._routeTargetEnding = null;
    if (this.module.interpreter.hasQueuedBeats) {
      this._routeTargetShows = true;
      return;
    }
    const last = this._checkpoints.length - 1;
    const ahead: RunAhead =
      this.endedAs() === "error"
        ? { kind: "error", message: null, at: null }
        : this.lookingAhead((story) =>
            runAhead(story, undefined, this._callDepthLimit),
          );
    const shows = ahead.kind === "beat";
    this._routeTargetEnding = this.endingAhead(ahead);
    this.restoreCheckpoint(last);
    if (shows || !this._shownBeat) {
      this._routeTargetShows = shows;
      return;
    }
    this.module.interpreter.requeue({ ...this._shownBeat, hold: true });
    const cursor = this._checkpointStepCursors[last];
    const decisionsTaken = this._checkpointDecisionsTaken[last];
    this._checkpoints.truncate(last);
    this.checkpoint();
    this._checkpointStepCursors[last] = cursor;
    this._checkpointShownBeats[last] = this._shownBeat;
    this._checkpointDecisionsTaken[last] = decisionsTaken;
    this._routeTargetShows = true;
  }

  protected reachTargetStoppedByEngine(): void {
    if (
      this._simulation !== "simulating" ||
      this._startAddress == null ||
      !this._runtimeState.pathsExecutedThisFrame.has(this._startAddress)
    ) {
      return;
    }
    this._vm.end();
    this._storyEnded = "error";
    this.endTargetWatch();
    this.checkpoint();
    this._simulation = "success";
  }

  protected endingAhead(ahead: RunAhead): GameEnding | null {
    if (ahead.kind === "beat" || ahead.kind === "unknown") {
      return null;
    }
    const at = ahead.at != null ? this.scriptLocationOf(ahead.at) : undefined;
    const location = at
      ? this.getDocumentLocation(at)
      : this.getLastExecutedDocumentLocation();
    if (ahead.kind === "error") {
      const raised =
        ahead.message === null
          ? this._routeErrors.findLast((e) => e.error.type === ErrorType.Error)
              ?.error
          : undefined;
      const message = ahead.message ?? raised?.message;
      const where = raised?.location ?? location;
      return message != null && where
        ? { kind: "error", location: where, error: { message, location: where } }
        : { kind: "error", location: where };
    }
    return { kind: ahead.kind, location };
  }

  jumpShowsBeat(address: ProgramAddress): boolean {
    this.jumpTo(address, true);
    return this.lookingAhead(showsBeatAhead);
  }

  protected lookingAhead<T>(look: (story: ProgramStory) => T): T {
    const story = this.story;
    story.endsTunnelAtBase = this._tunnelEndsAtBase;
    try {
      return look(story);
    } finally {
      story.endsTunnelAtBase = false;
    }
  }

  protected replayRoute(route: RoutePlan, startCheckpoint: number) {
    const resumed =
      startCheckpoint >= 0 && this.restoreCheckpoint(startCheckpoint);
    this._shownBeat = resumed
      ? this._checkpointShownBeats[startCheckpoint]
      : undefined;
    if (!resumed && startCheckpoint >= 0) {
      this._checkpoints.truncate(0);
      this._checkpointStepCursors.length = 0;
      this._checkpointShownBeats.length = 0;
      this._checkpointDecisionsTaken.length = 0;
      this._plannedRouteStepCursor = 0;
      this._routeErrors = [];
      this._routeSimulator = buildRouteSimulator(route.decisions);
    }
    if (!resumed) {
      for (const k of this._moduleNames) {
        this._modules[k]?.load({});
      }
      this._runtimeState = new RuntimeState();
      this.jumpToFlow(route.from);
    }

    this._simulation = "simulating";

    this._executingAddress = null;
    this._executingLocation = null;

    if (this._plannedRouteStepCursor >= route.steps.length - 1) {
      this.watchTargetWrites();
    }
    const story = this.story;
    const decisions = story.simulator;
    story.simulator = this._routeSimulator;
    try {
      this.recordingStoryChoices(() => this.continue(true));
    } finally {
      story.simulator = decisions;
      this._routeSimulator = null;
    }
  }

  protected plannedRouteStartsAs(from: string): boolean {
    return (
      this._plannedRoute?.from === from &&
      this.keptStartPlan(from).json === this._plannedRouteStart
    );
  }

  routeResumption(from: string, to: ProgramAddress): RouteResumption {
    const route = this._plannedRoute;
    if (!route || !this.plannedRouteStartsAs(from)) {
      return { replayOnly: false };
    }
    if ((route.pins ?? "") !== this.pinnedOptions.key) {
      return { replayOnly: false };
    }
    if (!this._program.changes) {
      return { replayOnly: false };
    }
    const validSteps = validAddressPrefixLength(
      route.steps,
      this._plannedRouteRoot,
      this.root,
      this._program.changes,
      this._plannedRouteChangeId,
    );
    const replayOnly = route.to === to && validSteps === route.steps.length;
    const pinned = this.pinnedOptions;
    const chunks = this._program.changes.chunks;
    const sameLine =
      route.to === to ||
      (chunks != null &&
        this._program.changes.since === this._plannedRouteChangeId &&
        chunks.dropped.length === 1 &&
        chunks.emitted.length === 1 &&
        chunks.dropped[0] === chunkOfAddress(route.to) &&
        chunks.emitted[0] === chunkOfAddress(to));
    const searchSteps = replayOnly
      ? validSteps
      : Math.min(
          validSteps,
          !sameLine
            ? stepsBeforeTargetDecision(route, pinned)
            : route.fallback
              ? stepsBeforePinMet(route, pinned)
              : stepsBeforeDeparture(route, pinned),
        );
    if (route.fallback) {
      const resume = this.findResumePoint(searchSteps);
      if (!resume) {
        return { validSteps, replayOnly: false };
      }
      return {
        validSteps,
        stepIndex: resume.stepIndex,
        resumeFrom: resume.point,
        checkpointIndex: resume.checkpointIndex,
        replayOnly,
      };
    }
    const replayCheckpointIndex =
      searchSteps < validSteps
        ? this.findReplayCheckpoint(validSteps)
        : undefined;
    const resume = this.findResumePoint(searchSteps);
    if (!resume) {
      return {
        validSteps,
        ...(replayCheckpointIndex != null ? { replayCheckpointIndex } : {}),
        replayOnly: false,
      };
    }
    return {
      validSteps,
      stepIndex: resume.stepIndex,
      resumeFrom: resume.point,
      checkpointIndex: resume.checkpointIndex,
      replayCheckpointIndex: Math.max(
        resume.checkpointIndex,
        replayCheckpointIndex ?? -1,
      ),
      replayOnly,
    };
  }

  protected static readonly LEVEL_ZERO_WORKS = 2;

  get levelZeroStore(): LevelZeroStore {
    return {
      find: (key) => this.heldLevelZeroWorks().get(key),
      keep: (work) => {
        const works = this.heldLevelZeroWorks();
        works.delete(work.key);
        works.set(work.key, work);
        for (const key of works.keys()) {
          if (works.size <= Game.LEVEL_ZERO_WORKS) {
            break;
          }
          works.delete(key);
        }
      },
    };
  }

  searchesFromLevelZeroWork(from: string, to: ProgramAddress): boolean {
    const chunk = chunkOfAddress(to);
    const pins = this.pinnedOptions.key;
    for (const work of this.heldLevelZeroWorks().values()) {
      if (work.from === from && work.pins === pins && !work.chunks.has(chunk)) {
        return true;
      }
    }
    return false;
  }

  protected heldLevelZeroWorks(): Map<string, LevelZeroWork> {
    const root = this.root;
    const changeId = this._program.changes?.id;
    if (this._levelZeroRoot !== root || this._levelZeroChangeId !== changeId) {
      const before = this._levelZeroRoot;
      for (const [key, work] of this._levelZeroWorks) {
        if (
          !before ||
          !levelZeroHolds(
            work,
            before,
            root,
            this._program.changes,
            this._levelZeroChangeId,
          )
        ) {
          this._levelZeroWorks.delete(key);
        }
      }
      this._levelZeroRoot = root;
      this._levelZeroChangeId = changeId;
    }
    return this._levelZeroWorks;
  }

  protected static readonly RESUME_CANDIDATES = 8;

  protected findResumePoint(validSteps: number): {
    stepIndex: number;
    checkpointIndex: number;
    point: RouteResumePoint;
  } | null {
    const route = this._plannedRoute;
    if (!route || validSteps < 1) {
      return null;
    }
    let tried = 0;
    for (let i = this._checkpoints.length - 1; i >= 0; i -= 1) {
      const cursor = this._checkpointStepCursors[i];
      if (cursor == null || cursor < 1 || cursor > validSteps) {
        continue;
      }
      if (tried >= Game.RESUME_CANDIDATES) {
        return null;
      }
      tried += 1;
      const point = this.readResumePoint(i, cursor, validSteps);
      if (point) {
        return { stepIndex: point.steps.length, checkpointIndex: i, point };
      }
    }
    return null;
  }

  protected findReplayCheckpoint(validSteps: number): number | undefined {
    if (!this._plannedRoute || validSteps < 1) {
      return undefined;
    }
    let tried = 0;
    for (let i = this._checkpoints.length - 1; i >= 0; i -= 1) {
      const cursor = this._checkpointStepCursors[i];
      if (cursor == null || cursor < 1 || cursor > validSteps) {
        continue;
      }
      if (tried >= Game.RESUME_CANDIDATES) {
        return undefined;
      }
      tried += 1;
      if (this.placeCheckpoint(i, cursor, validSteps)) {
        return i;
      }
    }
    return undefined;
  }

  protected readResumePoint(
    checkpointIndex: number,
    cursor: number,
    validSteps: number,
  ): RouteResumePoint | null {
    const route = this._plannedRoute;
    const placed = this.placeCheckpoint(checkpointIndex, cursor, validSteps);
    if (!route || !placed) {
      return null;
    }
    const { snapshot, at } = placed;
    const state = this._vm.imageOf(snapshot);
    if (!state) {
      return null;
    }
    const charge = route.fallback ? undefined : routeChargeAt(route, at);
    if (!route.fallback && !charge) {
      return null;
    }
    const taken = (route.steps[at - 1]?.decision ?? -1) + 1;
    const decisions = route.decisions.slice(0, taken);
    let conditions = 0;
    let choices = 0;
    for (const decision of decisions) {
      if (decision.kind === "condition") {
        conditions += 1;
      } else {
        choices += 1;
      }
    }
    return {
      state,
      steps: route.steps.slice(0, at),
      decisions,
      conditions: route.conditions.slice(0, conditions),
      choices: route.choices.slice(0, choices),
      ...(charge ? { charge } : {}),
    };
  }

  protected placeCheckpoint(
    checkpointIndex: number,
    cursor: number,
    validSteps: number,
  ): { snapshot: SnapshotId; at: number } | null {
    const route = this._plannedRoute;
    const snapshot = this._checkpoints.snapshotOf(checkpointIndex);
    if (
      !route ||
      snapshot === undefined ||
      !this._vm.canRestore(snapshot, "exact")
    ) {
      return null;
    }
    this.discardOpenStoryLine();
    if (!this._vm.restore(snapshot, "exact").ok) {
      return null;
    }
    const standing = this._vm.standing();
    const standingOn = standing.previous;
    if (standingOn === null) {
      return null;
    }
    let at = -1;
    for (let i = cursor - 1; i < validSteps; i += 1) {
      if (route.steps[i]!.address === standingOn) {
        at = i;
        break;
      }
    }
    if (at < 0) {
      return null;
    }
    const restsAfterStanding =
      standing.restsAfter !== null &&
      chunkOfAddress(standing.restsAfter) === chunkOfAddress(standingOn);
    if (at + 1 >= validSteps && !restsAfterStanding) {
      return null;
    }
    return { snapshot, at };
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
    const route = this._plannedRoute;
    if (!route || !route.steps[stepIndex]) {
      return null;
    }
    const steps = route.steps.map((step, i) =>
      i < stepIndex
        ? step
        : { seq: step.seq, address: step.address, decision: step.decision },
    );
    this.simulateRoute({ ...route, steps }, stepIndex, checkpointIndex);
    return this.newestCheckpoint();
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
    if (!this._plannedRoute || !this.plannedRouteStartsAs(newRoute.from)) {
      this._runtimeState = new RuntimeState();
      this.simulateRoute(newRoute);
      return this.newestCheckpoint();
    }

    const considered =
      limits == null
        ? newRoute.steps.length
        : Math.max(0, Math.min(limits.steps, newRoute.steps.length));
    let valid = considered;
    let lastValidOldRouteCheckpoint: number | null = null;
    while (valid > 0) {
      const step = newRoute.steps[valid - 1]!;
      lastValidOldRouteCheckpoint = this.stepCheckpoint(step.seq || "", {
        address: step.address,
        index: valid - 1,
        maxCheckpoint: limits?.checkpoint,
      });
      if (lastValidOldRouteCheckpoint !== null) {
        break;
      }
      valid -= 1;
    }

    if (lastValidOldRouteCheckpoint === null) {
      this._runtimeState = new RuntimeState();
      this.simulateRoute(newRoute);
      return this.newestCheckpoint();
    }

    const patchedSteps = this._plannedRoute.steps.slice(0, valid);
    for (let i = valid; i < newRoute.steps.length; i += 1) {
      patchedSteps.push(newRoute.steps[i]!);
    }
    const patchedRoute: RoutePlan = { ...newRoute, steps: patchedSteps };

    const fromStep = valid - 1;
    this.simulateRoute(patchedRoute, fromStep);
    return this.newestCheckpoint();
  }

  start(save: string = ""): void {
    this.cancelPreview();
    this._run.clear();
    this._state = "running";
    this._ending = null;
    this._errorEnding = null;
    this.notifyStarted();
    this._context.system.previewing = undefined;
    this._previewedAddress = undefined;
    for (const k of this._moduleNames) {
      this._modules[k]?.onStart();
    }
    this.showStartingDisplayMode();
    const resumed = this._resumeShown;
    this._resumeShown = undefined;
    if (resumed !== undefined) {
      this._resumeStill = true;
      this.observeStanding();
      this.noteSceneEntry(null);
      if (resumed && !resumed.choices?.length) {
        this.module.interpreter.requeue(resumed);
        this._resumeRequeued = true;
      }
      this.continue(true);
      this._resumeStill = false;
      this.endResumedEnding();
    } else if (this._simulation === "success") {
      this.observeStanding();
      this.saveFirstScene();
      this.continue(true);
    } else if (this._simulation === "fail") {
      this.module.interpreter.clearQueuedBeats();
      this.rewindStory();
      this.clearChoices("leave choices");
      if (this._startAddress != null) {
        this.jumpTo(this._startAddress, true);
      }
      this.observeScene(this._startAddress);
      this.saveFirstScene();
      this.continue();
    } else {
      if (save) {
        this.load(save);
        this.observeStanding();
      } else if (this._startAddress != null) {
        this.jumpTo(this._startAddress);
        this.observeScene(this._startAddress);
      }
      this.saveFirstScene();
      this.continue();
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
    this.unwatchDirectRuns();
    this._destroyed = true;
    this._settleDestroyed();
    this._clock?.stop();
    this._clock?.dispose();
    for (const k of this._moduleNames) {
      this._modules[k]?.onDestroy();
    }
    this._sceneTracker.reset();
    this._moduleNames = [];
    this._connection.incoming.removeAllListeners();
    this._connection.outgoing.removeAllListeners();
    this._coordinator = null;
  }

  checkpoint(): void {
    this._checkpoints.capture();
    this._checkpointStepCursors.length = this._checkpoints.length;
    this._checkpointShownBeats.length = this._checkpoints.length;
    this._checkpointDecisionsTaken.length = this._checkpoints.length;
    if (this._checkpoints.length > 0) {
      const simulating = this._simulation === "simulating";
      this._checkpointStepCursors[this._checkpoints.length - 1] = simulating
        ? this._plannedRouteStepCursor
        : undefined;
      this._checkpointShownBeats[this._checkpoints.length - 1] = simulating
        ? this._shownBeat
        : undefined;
      this._checkpointDecisionsTaken[this._checkpoints.length - 1] = simulating
        ? this._routeSimulator?.decisionsTaken()
        : undefined;
    }
  }

  protected recordsRun(): boolean {
    return (
      this._state === "running" &&
      this._simulation !== "simulating" &&
      !this._replaying
    );
  }

  protected recordBeat(shown: Instructions): void {
    const checkpoint = this._checkpoints.length - 1;
    this._run.record({ checkpoint, shown, menus: this._playedMenus.length });
    this._checkpoints.charge(checkpoint, JSON.stringify(shown).length * 2);
    const folded = this._checkpoints.fold(
      this._checkpointByteBudget,
      this._run.first!.checkpoint,
    );
    if (folded.length > 0) {
      this._run.drop(new Set(folded));
    }
  }

  protected forkRun(): void {
    const beat = this._run.current;
    if (!beat) {
      return;
    }
    this._run.truncateAfterCurrent();
    const kept = beat.checkpoint + 1;
    this._checkpoints.truncate(kept);
    this._checkpointStepCursors.length = kept;
    this._checkpointShownBeats.length = kept;
    this._checkpointDecisionsTaken.length = kept;
    this._playedMenus.length = beat.menus;
  }

  get history(): GameHistory {
    const run = this._run;
    const canRollBack = run.canRollBack;
    const canRollForward = run.canRollForward;
    const behindLatest = run.behindLatest;
    const canStepOut = this.stoppedDepth() > 1;
    return {
      canRollBack,
      canRollForward,
      behindLatest,
      canStepOut,
      rollBackRefusal: canRollBack ? null : HISTORY_REASONS.rollBack,
      rollForwardRefusal: canRollForward ? null : HISTORY_REASONS.rollForward,
      stepRefusal: behindLatest ? HISTORY_REASONS.step : null,
      stepOutRefusal: canStepOut ? null : HISTORY_REASONS.stepOut,
      heldChoices: run.heldChoices,
    };
  }

  async rollBack(to: RollTarget, choice?: number): Promise<RollResult> {
    if (choice != null) {
      const target = this._run.backToChoice(choice);
      return target === null
        ? {
            moved: false,
            reason: HISTORY_REASONS.choiceGone,
            history: this.history,
          }
        : this.rollTo(target);
    }
    const target = this._run.backFrom(to);
    return target === null
      ? { moved: false, reason: HISTORY_REASONS.rollBack, history: this.history }
      : this.rollTo(target);
  }

  async rollForward(to: RollTarget): Promise<RollResult> {
    const target = this._run.forwardFrom(to);
    return target === null
      ? {
          moved: false,
          reason: HISTORY_REASONS.rollForward,
          history: this.history,
        }
      : this.rollTo(target);
  }

  protected rollForwardOnTap(): void {
    this.rollForward("beat").catch((e) => this.log(e, "error"));
  }

  protected async rollTo(target: number): Promise<RollResult> {
    const beat = this._run.beats[target]!;
    const audio = this.module.audio;
    const ui = this.module.ui;
    const before = audio.loopsPlaying();
    const stage = stageOf(ui.state);
    if (!this.restoreCheckpoint(beat.checkpoint)) {
      throw new Error("This beat can no longer be restored.");
    }
    const menu = beat.shown.choices?.length ? this.rerunToMenu() : [];
    this._connection.beginEpoch();
    const roll = ++this._rolls;
    this._ending = null;
    this._errorEnding = null;
    this._coordinator = null;
    ui.setMotion(false);
    this.clearChoices("rollback cleanup");
    this._run.moveTo(target);
    this._executingLocation =
      this.lastExecutedScriptLocation() ?? this._executingLocation;
    this._awaiting = this._executingLocation;
    const { loops, stoppedLoops } = audio.settleLoops(before);
    const restored: SettledBeat = {
      beat: target,
      location: this._executingLocation
        ? this.getDocumentLocation(this._executingLocation)
        : null,
      choices: menu.map((c) =>
        this.module.interpreter.plainText(c.styledText),
      ),
      chosen: beat.chosen ?? null,
      textRevealed: true,
      transitionsEnded: true,
      oneShotsSilent: true,
      timersRestarted: true,
      loops,
      stoppedLoops,
    };
    this._rollsDrawing += 1;
    try {
      await Promise.race([
        Promise.all([
          ...this.clearStageBeyond(stage),
          ui.onRestore(),
          this.module.assets.onRestore(),
        ]),
        this._whenDestroyed,
      ]);
    } finally {
      this._rollsDrawing -= 1;
    }
    const history = this.history;
    if (roll !== this._rolls || this._destroyed) {
      return { moved: false, superseded: true, history };
    }
    this.showStartingDisplayMode();
    this.noteShownChoices(beat.shown);
    this._shownBeatOnScreen = beat.shown;
    this._coordinator = new Coordinator(this, beat.shown, {
      settled: "restored",
    });
    this.connection.emit(
      GameRolledMessage.type.notification({
        restored,
        history,
        executed: beat.executed && { ...beat.executed, history },
      }),
    );
    return { moved: true, restored, history };
  }

  protected clearStageBeyond(stage: Stage): Promise<void>[] {
    const ui = this.module.ui;
    const now = ui.state;
    const saved = ui.heldTextElements();
    const cleared: Promise<void>[] = [
      ui.text.change(
        "rollback cleanup",
        stage.text.filter((target) => {
          const elements = ui.textElements(target);
          return elements.length === 0 || !elements.every((el) => saved.has(el));
        }),
      ),
    ];
    for (const target of stage.image) {
      if (!now.image?.[target]) {
        cleared.push(ui.image.clear(target));
      }
    }
    for (const [target, keys] of stage.style) {
      const unset = unsetKeys(keys, now.style?.[target]);
      if (unset) {
        cleared.push(ui.style.update(target, unset));
      }
    }
    for (const [target, keys] of stage.attributes) {
      const unset = unsetKeys(keys, now.attributes?.[target]);
      if (unset) {
        cleared.push(ui.attributes.update(target, unset));
      }
    }
    for (const name of stage.layout) {
      if (!now.layout?.some((layout) => layout.name === name)) {
        cleared.push(ui.closeLayout(name, undefined, true));
      }
    }
    return cleared;
  }

  protected supersedeRolls(): void {
    if (this._rollsDrawing > 0) {
      this._connection.beginEpoch();
      this.module.audio.restartPending();
    }
    this._rolls += 1;
  }

  save(): string {
    return this.buildSave(false);
  }

  protected durableExecuted(executed: RecencyEntry[]): RecencyEntry[] {
    const root = this.root;
    const out: RecencyEntry[] = [];
    for (const entry of executed) {
      const form = typeof entry === "number" ? durableAddress(root, entry) : entry;
      if (form !== undefined) {
        out.push(form);
      }
    }
    return out;
  }

  protected placedExecuted(root: ProgramRoot, saved: RecencyEntry[]): RecencyEntry[] {
    const out: RecencyEntry[] = [];
    for (const entry of saved) {
      const address =
        typeof entry === "string" ? placeDurableAddress(root, entry) : undefined;
      if (address !== undefined) {
        out.push(address);
      }
    }
    return out;
  }

  protected buildSave(omitDeltaState: boolean, withStory = true): string {
    let story = "";
    let watchedCells: SaveData["watchedCells"];
    const state = this.programStory.state;
    try {
      if (withStory) {
        const watched = this._dataWatches.filter(
          (watch) =>
            watch.pointer && watch.pointerState === state.variablesState,
        );
        if (watched.length > 0) {
          state.cellsWritten = (cells) => {
            watchedCells = [];
            for (const watch of watched) {
              const cell = cells.get(watch.pointer!);
              if (cell !== undefined) {
                watchedCells.push({
                  dataId: watch.dataId,
                  cell,
                  tag: this.cellTag(watch.pointer!),
                });
              }
            }
          };
        }
        try {
          story = this.story.toSave(this._version);
        } finally {
          state.cellsWritten = null;
        }
      }
    } catch (e: any) {
      this.Error(e.message, ErrorType.Error);
    }
    const runtime = omitDeltaState
      ? this._runtimeState.toJSONWithoutCollections()
      : this._runtimeState.toJSON((executed) => this.durableExecuted(executed));
    const saveData: SaveData = {
      modules: {},
      context: {},
      story,
      runtime,
      simulatedFrom:
        this._simulation !== "none" ? this._simulateFlow : undefined,
    };
    if (watchedCells && watchedCells.length > 0) {
      saveData.watchedCells = watchedCells;
    }
    const ending = this._ending?.kind ?? this.endedAs();
    if (ending) {
      saveData.ending = ending;
    }
    const endingError =
      ending === "error"
        ? (this._ending?.error ?? this._errorEnding ?? this._savedErrorEnding)
        : null;
    if (endingError) {
      saveData.endingError = endingError;
    }
    const beatStart =
      this.programStory.state.beatImage === null
        ? null
        : this._beatStartInterpreter;
    for (const k of this._moduleNames) {
      const module = this._modules[k];
      if (module) {
        saveData.modules[k] =
          beatStart !== null && module === this.module.interpreter
            ? beatStart
            : module.state;
      }
    }
    const serialized = JSON.stringify(saveData);
    return serialized;
  }

  load(saveJSON: string) {
    return this.loadProgramSave(this.story, saveJSON);
  }

  protected formKeyedStoryValues(): SaveValues {
    const source = this.startingValueSource();
    const read = readStoryValues(this.story, source);
    return {
      values: formKeyedValues(this.story, source, read.values),
      frames: read.frames,
    };
  }

  saveHere(entry?: SaveValues): GameSave | null {
    const scene = this._sceneTracker.current;
    const location = this.getLastExecutedDocumentLocation();
    if (!scene || !location) {
      return null;
    }
    const saveData = JSON.parse(this.buildSave(false)) as SaveData;
    if (!saveData.story) {
      return null;
    }
    delete saveData.simulatedFrom;
    if (this._shownBeatOnScreen) {
      saveData.shown = this._shownBeatOnScreen;
      const before = this._coordinator?.imageRecordsBefore;
      const pending = this._coordinator?.styleImageRecordsAfter;
      if (before && saveData.modules["ui"]) {
        writeImageRecords(saveData.modules["ui"], before);
      }
      if (pending && saveData.modules["ui"]) {
        writeStyleImageRecords(saveData.modules["ui"], this.module.ui.withStyleReports(pending));
      }
    }
    const beat = this.lastExecutedAddress();
    const statement =
      beat !== undefined ? statementSave(this.root, beat) : undefined;
    if (statement) {
      saveData.beat = statement;
    }
    return {
      data: JSON.stringify(saveData),
      scene,
      uri: location.uri,
      line: location.range.start.line,
      ...(entry ? { entry } : {}),
    };
  }

  protected saveFirstScene(): void {
    if (this._savesSceneEntries) {
      this.noteSceneEntry(this._sceneTracker.current);
    }
  }

  protected writeSceneSave(): void {
    const due = this._sceneSaveDue;
    const entered = this._sceneEntryValues;
    this._sceneSaveDue = null;
    this._sceneEntryValues = undefined;
    if (due === null || this._sceneTracker.current !== due) {
      return;
    }
    const save = this.saveHere(entered);
    if (save) {
      this.connection.emit(GameSavedSceneEntryMessage.type.notification({ save }));
    }
  }

  loadToResume(saveJSON: string): boolean {
    if (!this.load(saveJSON)) {
      return false;
    }
    const saveData = JSON.parse(saveJSON) as SaveData;
    const shown = saveData.shown ?? null;
    this._resumeShown = shown;
    const saved: UIState | undefined = saveData.modules["ui"];
    this._resumeImageRecords = shown && saved ? pickImageRecords(saved) : undefined;
    this._resumeStyleImageRecords = shown && saved ? pickStyleImageRecords(saved) : undefined;
    if (this._resumeStyleImageRecords) {
      this.module.ui.trackStyleReports();
    } else {
      this.module.ui.untrackStyleReports();
    }
    const ui = this.module.ui;
    ui.keepThroughConnect(
      shown ? keptThroughMenu(this, shown, ui.savedTargets()) : [],
    );
    return true;
  }

  protected scratchStory(): ProgramStory {
    const story = new ProgramStory(this.root, {
      saveHistory: this._saveHistory,
    });
    story.keepBeatImages = true;
    return story;
  }

  saveRefusal(saveJSON: string): string | null {
    try {
      const saveData = JSON.parse(saveJSON) as SaveData;
      this.story.checkSave(saveData.story);
      if (saveData.beat && !placesStatement(this.root, saveData.beat)) {
        return "The saved line is gone.";
      }
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  saveValuesOf(saveJSON: string): SaveValues {
    const story = this.scratchStory();
    story.loadSave((JSON.parse(saveJSON) as SaveData).story);
    return readStoryValues(story, this.startingValueSource());
  }

  protected valuesOfSave(save: SaveSource): SaveValues {
    const source = this.startingValueSource();
    if (save.entry) {
      return {
        values: lineKeyedValues(this.story, source, save.entry.values),
        frames: save.entry.frames,
      };
    }
    const story = this.scratchStory();
    const json = (JSON.parse(save.data) as SaveData).story;
    let unplaced: SavedFrameScopes[] | undefined;
    try {
      story.loadSave(json);
    } catch {
      unplaced = story.loadSaveValues(json);
    }
    if (save.edits?.length) {
      applySaveValueChanges(story, source, Object.fromEntries(save.edits));
    }
    const read = readStoryValues(story, source);
    if (!unplaced) {
      return read;
    }
    const saved = savedFrameValues(story, unplaced, save.edits);
    return {
      values: {
        ...Object.fromEntries(Object.entries(read.values).filter(([key]) => !readLocalKey(key))),
        ...saved.values,
      },
      frames: saved.frames,
    };
  }

  saveListing(save: SaveSource, start: string, keep: readonly string[] = []): SaveListed {
    const root = this.root;
    const listing = this.startingValueListing(start);
    const counts = startingValueTargets(this.story, this.startingValueSource()).counts;
    const kept = new Map<number, string>();
    for (const key of keep) {
      const countId = isFormKey(key) ? countOfFormKey(root, key) : undefined;
      if (countId !== undefined && !kept.has(countId)) {
        kept.set(countId, key);
      }
    }
    const rowKeys = new Map<string, string>();
    for (const item of listing.items) {
      const countId = isPlaceKey(item.key) ? counts.get(item.key) : undefined;
      if (countId !== undefined) {
        rowKeys.set(item.key, kept.get(countId) ?? countFormKey(root, countId));
      }
    }
    const values = this.valuesOfSave(save);
    return {
      listing: {
        ...listing,
        items: listing.items.map((item) =>
          rowKeys.has(item.key) ? { ...item, key: rowKeys.get(item.key)! } : item,
        ),
      },
      values: {
        ...values,
        values: Object.fromEntries(
          Object.entries(values.values).map(([key, value]) => [rowKeys.get(key) ?? key, value]),
        ),
      },
    };
  }

  saveStartingValuesOf(save: SaveSource, start: string): StartingValueSet {
    return saveStartingValues(this.valuesOfSave(save), this.startingValueListing(start));
  }

  protected sameValueKey(a: string, b: string): boolean {
    if (a === b) {
      return true;
    }
    if (!isFormKey(a) || !isFormKey(b)) {
      return false;
    }
    const count = countOfFormKey(this.root, a);
    return count !== undefined && count === countOfFormKey(this.root, b);
  }

  protected editedData(save: SaveSource, edits: readonly [string, string][]): string {
    const saveData = JSON.parse(save.data) as SaveData;
    const story = this.scratchStory();
    const source = this.startingValueSource();
    saveData.story = story.editedSave(saveData.story, () =>
      applySaveValueChanges(story, source, Object.fromEntries(edits)),
    );
    return JSON.stringify(saveData);
  }

  editSave(save: SaveSource, key: string, value: string): SaveSource {
    if (isFormKey(key) && countOfFormKey(this.root, key) === undefined) {
      throw new Error("The option or alternator is no longer in the script.");
    }
    const edits: [string, string][] = [
      ...(save.edits ?? []).filter(([edited]) => !this.sameValueKey(edited, key)),
      [key, value],
    ];
    const local = readLocalKey(key);
    const shared =
      local && save.entry ? sharedLocalFrames(save.entry.frames, local.frame, local.name) : [];
    const keys = local && shared.length ? shared.map((i) => localKey(i, local.name)) : [key];
    const entry: SaveValues | undefined = save.entry && {
      values: keys.reduce(
        (values, shown) => withSavedValue(values, shown, value),
        Object.fromEntries(
          Object.entries(save.entry.values).filter(([entered]) => !this.sameValueKey(entered, key)),
        ),
      ),
      frames: save.entry.frames.map((frame, i) =>
        local && (shared.length ? shared.includes(i) : i === local.frame)
          ? withSavedLocal(frame, local.name, value)
          : frame,
      ),
    };
    const kept = entry ? { entry } : {};
    if (this.saveRefusal(save.data) !== null) {
      return { data: save.data, ...kept, edits };
    }
    return { data: this.editedData(save, edits), ...kept };
  }

  playableSave(save: SaveSource): SaveSource {
    const refusal = this.saveRefusal(save.data);
    if (refusal !== null) {
      throw new Error(refusal);
    }
    if (!save.edits?.length) {
      return save;
    }
    return {
      data: this.editedData(save, save.edits),
      ...(save.entry ? { entry: save.entry } : {}),
    };
  }

  newestCheckpoint(): StoredCheckpoint | null {
    const checkpoint = this._checkpoints.checkpointAt(-1);
    return checkpoint && this._vm.canSaveAt(checkpoint.snapshot)
      ? checkpoint
      : null;
  }

  checkpointJson(checkpoint: StoredCheckpoint | null): string | null {
    return checkpoint ? this._checkpoints.jsonOf(checkpoint) : null;
  }

  loadCheckpoint(checkpoint: StoredCheckpoint): boolean {
    try {
      if (!this._vm.canSaveAt(checkpoint.snapshot)) {
        throw new Error("The save holds no story to load");
      }
      const saveData: SaveData = JSON.parse(checkpoint.body);
      this.checkSaveModules(saveData);
      const rt = checkpoint.runtime;
      const runtime = RuntimeState.of({
        pe: this.placedExecuted(this.root, this.durableExecuted(rt.pe)),
        ce: rt.ce,
        cde: rt.cde,
      });
      if (!this._vm.loadSnapshot(checkpoint.snapshot).ok) {
        const json = this.checkpointJson(checkpoint);
        return json !== null && this.load(json);
      }
      for (const watch of this._dataWatches) {
        watch.pointer = null;
        watch.pointerState = null;
      }
      this.finishLoad(saveData, runtime);
      return true;
    } catch (e) {
      this.log(e, "error");
    }
    return false;
  }

  protected checkSaveModules(saveData: SaveData): void {
    const isRecord = (value: unknown) =>
      typeof value === "object" && value !== null && !Array.isArray(value);
    if (!isRecord(saveData.modules)) {
      throw new Error("The save holds no module states to load");
    }
    for (const k of this._moduleNames) {
      if (this._modules[k] && !isRecord(saveData.modules[k])) {
        throw new Error(`The save holds no state for the module ${k}`);
      }
    }
  }

  protected finishLoad(saveData: SaveData, runtime: RuntimeState): void {
    this.cancelPreview();
    for (const k of this._moduleNames) {
      const module = this._modules[k];
      if (module) {
        module.load(saveData.modules[k]);
      }
    }
    this._runtimeState = runtime;
    this._awaiting = this.lastExecutedScriptLocation();
    this.restoreSavedStory(saveData);
  }

  protected static savedEnding(saveData: SaveData): StoryEnding | null {
    return saveData.ending === "fin" ||
      saveData.ending === "out" ||
      saveData.ending === "error"
      ? saveData.ending
      : null;
  }

  protected static savedErrorEnding(
    saveData: SaveData,
  ): { message: string; location: DocumentLocation } | null {
    const error = saveData.ending === "error" ? saveData.endingError : null;
    return error && typeof error.message === "string" && error.location
      ? { message: error.message, location: error.location }
      : null;
  }

  protected loadProgramSave(program: ProgramStory, saveJSON: string): boolean {
    try {
      const saveData: SaveData =
        typeof saveJSON === "string" ? JSON.parse(saveJSON) : saveJSON;
      if (typeof saveData?.story !== "string" || !saveData.story) {
        throw new Error("The save holds no story to load");
      }
      this.checkSaveModules(saveData);
      if (typeof saveData.runtime !== "string") {
        throw new Error("The save holds no runtime record to load");
      }
      const runtime = RuntimeState.read(saveData.runtime);
      program.checkSave(saveData.story);
      runtime.pathsExecutedThisFrame = RecencySet.from(
        this.placedExecuted(program.root, runtime.pathsExecutedThisFrame.toArray()),
      );
      const noted = new Map<string, { cell: number; tag: string }>();
      if (Array.isArray(saveData.watchedCells)) {
        for (const entry of saveData.watchedCells) {
          if (
            typeof entry?.dataId === "string" &&
            Number.isInteger(entry?.cell) &&
            typeof entry?.tag === "string"
          ) {
            noted.set(entry.dataId, { cell: entry.cell, tag: entry.tag });
          }
        }
      }
      for (const [dataId, note] of noted) {
        const watch = this._dataWatches.find((w) => w.dataId === dataId);
        if (!watch?.pointer || this._cellTags.get(watch.pointer) !== note.tag) {
          noted.delete(dataId);
        }
      }
      const read: { cells: Map<number, VariablePointerValue> | null } = {
        cells: null,
      };
      if (noted.size > 0) {
        program.state.cellsRead = (cells) => {
          read.cells = new Map(cells);
        };
      }
      try {
        this.recordingStoryChoices(() => program.loadSave(saveData.story));
      } finally {
        program.state.cellsRead = null;
      }
      for (const watch of this._dataWatches) {
        const note = noted.get(watch.dataId);
        const cell = note ? read.cells?.get(note.cell) : undefined;
        if (cell) {
          this._cellTags.set(cell, note!.tag);
        }
        watch.pointer = cell ?? null;
        watch.pointerState = cell ? program.state.variablesState : null;
      }
      this.finishLoad(saveData, runtime);
      return true;
    } catch (e) {
      this.log(e, "error");
    }
    return false;
  }

  restoreCheckpoint(index: number): boolean {
    const entry = this._checkpoints.checkpointAt(index);
    if (!entry || index < 0 || !this._vm.canRestore(entry.snapshot)) {
      return false;
    }
    this.cancelPreview();
    this.discardOpenStoryLine();
    if (!this._vm.restore(entry.snapshot).ok) {
      return false;
    }
    const saveData = JSON.parse(entry.body) as SaveData;
    for (const k of this._moduleNames) {
      this._modules[k]?.load(saveData.modules[k]);
    }
    this._runtimeState = RuntimeState.of(entry.runtime);
    this.restoreSavedStory(saveData);
    return true;
  }

  protected restoreSavedStory(saveData: SaveData): void {
    this._storyEnded = Game.savedEnding(saveData);
    this._savedErrorEnding = Game.savedErrorEnding(saveData);
    if (saveData.simulatedFrom) {
      this._simulation = "success";
      this.simulateFlow = saveData.simulatedFrom;
    } else {
      this._tunnelEndsAtBase = false;
    }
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

  protected rewindStory() {
    this.discardOpenStoryLine();
    this.resetStory();
  }

  protected resetStory(seed?: number): void {
    if (seed !== undefined) {
      this._seed = seed;
    }
    const { diagnostics, conditions } = this._vm.reset(this._seed);
    for (const condition of conditions) {
      this._runtimeState.recordCondition(condition.value);
    }
    this.reportDiagnostics(diagnostics);
    this.loseTargetWatch();
    this._storyEnded = null;
  }

  protected discardOpenStoryLine() {
    this._awaiting = null;
  }

  reset() {
    this.cancelPreview();
    this._ending = null;
    this._errorEnding = null;
    this._savedErrorEnding = null;
    this.rewindStory();
    this._sceneTracker.reset();
    for (const k of this._moduleNames) {
      const module = this._modules[k];
      if (module) {
        module.reset();
      }
    }
  }

  continue(preserveExecutionInfo?: boolean) {
    if (this._ending) {
      return true;
    }
    this.supersedeRolls();
    if (this._run.behindLatest) {
      this.forkRun();
    }
    if (
      !preserveExecutionInfo &&
      !(this.module.interpreter.shouldFlush() && !this.readsAhead("continue"))
    ) {
      this._runtimeState = new RuntimeState();
    }
    this._awaiting = null;

    this.resetExecutionBudget();
    this.refreshDataWatches();

    this.clearVariableReferences();
    this._coordinator = null;
    let done = false;
    const outer = !this._stepping;
    this._stepping = true;
    try {
      do {
        done = this.stepWithinBudget();
      } while (!done);
    } finally {
      if (outer) {
        this._stepping = false;
      }
    }
    if (outer) {
      this.endOnError();
    }

    if (
      this._simulation !== "simulating" &&
      !this._holdingFlush &&
      !this._replaying
    ) {
      this.notifyExecuted();
    }

    if (outer) {
      this.carryOn();
    }

    return done;
  }

  protected carryOn(): void {
    if (
      this._carrying ||
      this._simulation === "simulating" ||
      this._replaying ||
      this.context.system.previewing
    ) {
      return;
    }
    this._carrying = true;
    try {
      let carried = 0;
      while (carried < CARRY_LIMIT && this._coordinator?.carryOn()) {
        carried += 1;
      }
    } finally {
      this._carrying = false;
    }
  }

  protected stoppedDepth(): number {
    const state = this.story.state;
    const depth = state.callstackDepth;
    const frames = this.story.debugFrames(
      state.callStack.currentThread.threadIndex,
      this.lastExecutedAddress() ?? -1,
    );
    return frames && this.visibleFrameCount(frames) < frames.length
      ? depth - 1
      : depth;
  }

  protected visibleFrameCount(frames: { address: number }[]): number {
    const top = frames.at(-1);
    const caller = frames.at(-2);
    return top && caller && top.address >= 0 && top.address === caller.address
      ? frames.length - 1
      : frames.length;
  }

  protected resetExecutionBudget() {
    this._executionBudgetExhausted = false;
    this._executionStepsRemaining = this._executionStepLimit;
  }

  step(traversal: "in" | "out" | "over" | "continue" = "continue"): boolean {
    if (this._ending) {
      return true;
    }
    if (this._run.behindLatest) {
      return false;
    }
    this.supersedeRolls();
    this.cancelPreview();
    this._awaiting = null;
    this.resetExecutionBudget();
    this.refreshDataWatches();
    const origin = {
      depth: this.stoppedDepth(),
      location: this._executingLocation,
    };
    this._announcedStop = false;
    this._steppingInThroughEntry = false;
    const outer = !this._stepping;
    this._stepping = true;
    let done = false;
    try {
      done = this.stepWithinBudget(traversal, origin);
      while (!done && traversal !== "continue") {
        done = this.stepWithinBudget(traversal, origin);
      }
    } finally {
      if (outer) {
        this._stepping = false;
      }
    }
    if (outer) {
      this.endOnError();
    }
    if (traversal !== "continue" && !this._announcedStop) {
      this.notifyStepped();
    }
    this.module.assets.releaseAbandonedGates();
    return done;
  }

  protected stepWithinBudget(
    traversal: "in" | "out" | "over" | "continue" = "continue",
    origin?: { depth: number; location: ScriptLocation | null },
  ): boolean {
    const initialCallstackDepth =
      origin?.depth ?? this._vm.standing().callDepth;
    const initialExecutedLocation =
      origin?.location ?? this._executingLocation;
    let returnedAt: ProgramAddress | undefined;

    while (true) {
      if (this._executionStepsRemaining <= 0) {
        this._executionBudgetExhausted = true;
        this.Error(
          `Execution exceeded ${this._executionStepLimit} ${
            this._executionStepLimit === 1 ? "step" : "steps"
          }: possible infinite loop`,
          ErrorType.Error,
        );
        return true;
      }
      this._executionStepsRemaining -= 1;

      const address = this._positions.previous();
      if (address != null) {
        if (address !== this._executingAddress) {
          this._executingAddress = address;
          this.observeScene(address);
          if (
            this._plannedRoute &&
            this._plannedRouteStepCursor < this._plannedRoute?.steps.length
          ) {
            const step = this._plannedRoute.steps[this._plannedRouteStepCursor];
            if (step) {
              if (step.address === address) {
                const latestCheckpoint = this._checkpoints.length - 1;
                if (latestCheckpoint >= 0) {
                  step.checkpoint = latestCheckpoint;
                }
                this._plannedRouteStepCursor++;
                if (
                  this._plannedRouteStepCursor ===
                  this._plannedRoute.steps.length - 1
                ) {
                  this.watchTargetWrites();
                }
              }
            }
          }
        }
      }

      const status = this._vm.standing().status;
      if (status !== "paused") {
        if (
          this._simulation === "simulating" &&
          this._startAddress != null &&
          this._runtimeState.pathsExecutedThisFrame.has(this._startAddress)
        ) {
          this.showSimulatedScreenLine();
          this.endTargetWatch();
          this.checkpoint();
          this._simulation = "success";
          return true;
        }
      }

      if (
        (this.module.interpreter.shouldFlush() &&
          !this.readsAhead(traversal) &&
          !this.simulationCarriesScreenLine()) ||
        !Game.runs(status)
      ) {
        if (traversal !== "continue" && this.presentsAtStop()) {
          const next = this.module.interpreter.nextBeat;
          if (
            Game.runs(status) &&
            next &&
            drawsSettled(next) &&
            this.insideSteppedFrame(traversal, initialCallstackDepth)
          ) {
            this.module.interpreter.flush();
            this.showBeat(next, "settled", true);
            this.pause();
            continue;
          }
          this.notifyStepped();
          return true;
        }
        const instructions = this.flushBeat();
        if (this._holdingFlush) {
          this._held = { instructions: instructions ?? null };
          return true;
        }
        if (this._finishingRun && instructions) {
          if (instructions.auto) {
            for (const [channel, events] of Object.entries(instructions.audio ?? {})) {
              if (!SKIPPED_AUDIO_CHANNELS.has(channel)) {
                ownList(this._finishingRun.audio, channel).push(...events);
              }
            }
            this.showBeat(instructions, "settled", true);
            continue;
          }
          this.showBeat(instructions, "whole");
          return true;
        }
        this.showBeat(instructions ?? null, "playing");
        if (this._simulation === "simulating") {
          if (!Game.runs(this._vm.standing().status)) {
            return true;
          }
          continue;
        }
        if (!this._coordinator) {
          this.module.ui.reveal();
        }
        return true;
      } else {
        if (status === "ready") {
          this._beatStartInterpreter = structuredClone(
            this.module.interpreter.state,
          );
        }
        const budget = this._executionStepsRemaining;
        const run = this.noticingWatchedWrites(() =>
          this._vm.run({
            steps: 1,
            callbackSteps: budget,
            callDepth: this._callDepthLimit,
            tunnelAtBase: this._tunnelEndsAtBase ? "end" : "error",
            recordExecuted: this._breakAddresses.size > 0,
            recordBeatAddresses: true,
          }),
        );
        this._executionStepsRemaining -= Math.max(0, run.steps - 1);
        const overran = run.steps - 1 > budget;
        this.noteRun(run, overran);
        if (overran) {
          continue;
        }
        let hit = run.executed.some((address) =>
          this._breakAddresses.has(address),
        );
        if (this._dataWatches.length > 0 && this.dataWatchesChanged()) {
          hit = true;
        }
        if (run.stop.kind === "depthLimit") {
          this._vm.end();
          this.Error(
            callDepthExceededMessage(this._callDepthLimit),
            ErrorType.Error,
          );
          this.reachTargetStoppedByEngine();
          return true;
        }

        const prevExecutedLocation = this._executingLocation;
        const location = this.scriptLocationOf(
          run.standing.previous ?? undefined,
        );
        if (location) {
          this._executingLocation = location;
        }

        const shown = Game.shownBy(run.stop);
        if (shown) {
          const screenLine = this.simulationCarriesScreenLine()
            ? this.module.interpreter.flush()
            : undefined;
          this.module.interpreter.queue(
            shown.display,
            shown.choices.map((choice) => choice.styledText),
            shown.styledText,
            location,
          );
          if (screenLine) {
            this.placeSimulatedScreenLine(screenLine);
          }
        }

        if (this._simulation !== "simulating") {
          if (hit) {
            this.notifyHitBreakpoint();
            return true;
          }
          if (traversal === "continue") {
            return false;
          }
          if (traversal === "in") {
            const last = this._positions.previous();
            if (last != null && this.entryCode().has(last)) {
              this._steppingInThroughEntry = true;
              continue;
            }
            if (this._steppingInThroughEntry) {
              this._steppingInThroughEntry = false;
              this.notifyStepped();
              return true;
            }
          }

          const address = this._positions.previous();
          const returned =
            traversal !== "in" &&
            this.stoppedDepth() < initialCallstackDepth;
          if (returned) {
            returnedAt ??= address;
          }
          const ranInCaller = returned && address !== returnedAt;
          if (
            !ranInCaller &&
            (sameLocation(prevExecutedLocation, this._executingLocation) ||
              sameLocation(initialExecutedLocation, this._executingLocation))
          ) {
            continue;
          }

          if (!this.insideSteppedFrame(traversal, initialCallstackDepth)) {
            this.notifyStepped();
            return true;
          }
        }

        return false;
      }
    }
  }

  protected static runs(status: Standing["status"]): boolean {
    return status === "ready" || status === "paused";
  }

  protected static shownBy(stop: Stop): {
    display: readonly Value[];
    choices: readonly Choice[];
    styledText: string;
  } | null {
    const beat =
      stop.kind === "beat"
        ? stop.beat
        : stop.kind === "choices" || stop.kind === "chose"
          ? stop.caption
          : stop.kind === "ended"
            ? stop.last
            : null;
    const choices =
      stop.kind === "choices" || stop.kind === "chose" ? stop.choices : [];
    if (!beat?.text && !beat?.display.length && choices.length === 0) {
      return null;
    }
    return {
      display: beat?.display ?? [],
      choices: stop.kind === "chose" ? [] : choices,
      styledText: beat?.styledText ?? "",
    };
  }

  protected noteRun(run: RunResult, overran: boolean): void {
    for (const condition of run.conditions) {
      this._runtimeState.recordCondition(condition.value);
    }
    const stop = run.stop;
    if (stop.kind === "ended" && stop.ending !== null) {
      this._storyEnded = stop.ending;
      if (stop.tunnelReturn) {
        this._tunnelEndedAt = stop.address;
      }
    }
    this.reportDiagnostics(
      overran ? run.diagnostics.slice(0, -1) : run.diagnostics,
    );
    for (const address of run.beatAddresses) {
      this._runtimeState.recordExecution(address);
    }
  }

  noteCall(record: CallRecord): void {
    for (const condition of record.conditions) {
      this._runtimeState.recordCondition(condition.value);
    }
    this.reportDiagnostics(record.diagnostics);
  }

  reportDiagnostics(diagnostics: readonly Diagnostic[]): void {
    for (const severity of ["error", "warning"] as const) {
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === severity) {
          this.reportDiagnostic(diagnostic);
        }
      }
    }
  }

  protected reportDiagnostic(diagnostic: Diagnostic): void {
    this.Error(
      diagnostic.message,
      diagnostic.severity === "warning" ? ErrorType.Warning : ErrorType.Error,
      this.scriptLocationOf(diagnostic.address ?? this._positions.previous()) ??
        this._executingLocation,
    );
  }

  protected rerunToMenu(): readonly Choice[] {
    for (;;) {
      const run = this._vm.run({
        tunnelAtBase: this._tunnelEndsAtBase ? "end" : "error",
      });
      this.reportDiagnostics(run.diagnostics);
      if (run.stop.kind === "choices") {
        return run.stop.choices;
      }
      if (run.stop.kind !== "beat") {
        return [];
      }
    }
  }

  protected menuShowing(): readonly Choice[] {
    if (this._vm.standing().status !== "choosing") {
      return [];
    }
    const { stop } = this._vm.run();
    return stop.kind === "choices" ? stop.choices : [];
  }

  protected endedAs(): StoryEnding | null {
    return this._vm.standing().status === "stopped" ? this._storyEnded : null;
  }

  protected readsAhead(traversal: "in" | "out" | "over" | "continue"): boolean {
    if (traversal !== "continue" || this._simulation === "simulating") {
      return false;
    }
    return streamRun(this, this.module.interpreter.queuedBeats, this._resumeRequeued).open;
  }

  protected simulationCarriesScreenLine(): boolean {
    if (this._simulation !== "simulating") {
      return false;
    }
    const queued = this.module.interpreter.queuedBeats;
    const beat = queued[0];
    return (
      queued.length === 1 &&
      beat?.layout != null &&
      !beat.text &&
      !beat.load?.length &&
      !beat.cutscene?.length &&
      !beat.choices?.length
    );
  }

  protected _simulatedScreenLine: Instructions | null = null;

  protected placeSimulatedScreenLine(screenLine: Instructions): void {
    const interpreter = this.module.interpreter;
    const queued = interpreter.queuedBeats;
    const beat = queued[0];
    const above = screenLine.source;
    const below = beat?.source;
    const joined =
      beat?.text &&
      !beat.load?.length &&
      !beat.cutscene?.length &&
      above != null &&
      below != null &&
      above[0] === below[0] &&
      above[3] + 1 === below[1] &&
      this._startAddress != null &&
      this._runtimeState.pathsExecutedThisFrame.has(this._startAddress)
        ? interpreter.joinLayoutBefore(beat, screenLine)
        : undefined;
    if (joined) {
      interpreter.flush();
      interpreter.requeue(joined);
      return;
    }
    interpreter.requeue(screenLine);
    this._simulatedScreenLine = screenLine;
  }

  protected showSimulatedScreenLine(): void {
    const screenLine = this._simulatedScreenLine;
    this._simulatedScreenLine = null;
    if (screenLine && this.module.interpreter.nextBeat === screenLine) {
      this.showBeat(this.flushBeat() ?? null, "playing");
    }
  }

  protected flushBeat(): Instructions | undefined {
    const interpreter = this.module.interpreter;
    const beat = interpreter.flush();
    const counted = this._resumeRequeued;
    this._resumeRequeued = false;
    return beat && markRun(this, beat, interpreter.queuedBeats, counted);
  }

  protected insideSteppedFrame(
    traversal: "in" | "out" | "over",
    initialCallstackDepth: number,
  ): boolean {
    const depth = this.stoppedDepth();
    if (traversal === "out") {
      return depth >= initialCallstackDepth;
    }
    if (traversal === "over") {
      return depth > initialCallstackDepth;
    }
    return false;
  }

  protected showBeat(
    instructions: Instructions | null,
    drawing: "settled" | "held" | "playing" | "whole",
    passing = false,
  ) {
    const ending = this.storyEnding(instructions);
    if (instructions) {
      this._coordinator = new Coordinator(this, instructions, {
        settled: drawing === "settled" ? "presented" : undefined,
        held: drawing === "held",
        still: this._resumeStill,
        imageRecordsBefore: this._resumeImageRecords,
        styleImageRecordsAfter: this._resumeStyleImageRecords,
        ...(drawing === "whole"
          ? { whole: true, audio: this._finishingRun?.audio ?? {} }
          : {}),
      });
      this._resumeStill = false;
      this._resumeRequeued = false;
      this._resumeImageRecords = undefined;
      this._resumeStyleImageRecords = undefined;
      if (this._simulation !== "simulating") {
        this.noteShownChoices(instructions);
        this._shownBeatOnScreen = instructions;
      } else {
        this._shownBeat = instructions;
      }
      if (
        !passing &&
        !ending &&
        !instructions.auto &&
        !this._coordinator.shouldContinue() &&
        this._simulation !== "simulating" &&
        (!(instructions.load || instructions.cutscene) ||
          (instructions.choices?.length ?? 0) > 0)
      ) {
        this.notifyAwaitingInteraction(
          (instructions.choices?.length ?? 0) > 0,
        );
      }
    }
    if (instructions || this._simulation !== "simulating") {
      this.checkpoint();
    }
    if (instructions && this.recordsRun()) {
      this.recordBeat(instructions);
    }
    if (
      instructions &&
      this._sceneSaveDue !== null &&
      this._simulation !== "simulating"
    ) {
      this.writeSceneSave();
    }
    if (ending) {
      this.endStory(ending);
    }
  }

  protected presentsAtStop(): boolean {
    return (
      this._state === "running" &&
      this._simulation !== "simulating" &&
      !this._holdingFlush &&
      !this._run.behindLatest &&
      this.module.interpreter.hasQueuedBeats
    );
  }

  protected stopAt(reason: HeldStop["reason"]): StoppedBeat {
    this._announcedStop = true;
    this.holdStop(reason);
    if (!this.presentsAtStop()) {
      return "none";
    }
    const beat = this.module.interpreter.flush()!;
    const settled = drawsSettled(beat);
    this.showBeat(beat, settled ? "settled" : "held");
    this.pause();
    return settled ? "shown" : "held";
  }

  autoAdvancedToContinue() {
    if (this._ending || this._run.behindLatest) {
      return;
    }
    this.notifyAutoAdvancedToContinue();
    this.continue();
  }

  clickedToFinishRun() {
    if (this._ending) {
      return;
    }
    if (this._run.behindLatest) {
      this.rollForwardOnTap();
      return;
    }
    this.notifyClickedToContinue();
    this._finishingRun = { audio: {} };
    try {
      this.continue();
    } finally {
      this._finishingRun = null;
    }
  }

  clickedToContinue() {
    if (this._ending) {
      return;
    }
    if (this._run.behindLatest) {
      this.rollForwardOnTap();
      return;
    }
    this.notifyClickedToContinue();
    this.continue();
  }

  chosePathToContinue(index: number) {
    if (this._ending) {
      return;
    }
    const menu = this.menuShowing();
    if (!Number.isInteger(index) || index < 0 || index >= menu.length) {
      throw new Error("choice out of range");
    }
    const beat = this._run.current;
    let made: { checkpoint: number; text: string } | null = null;
    if (beat?.shown.choices?.length) {
      made = {
        checkpoint: beat.checkpoint,
        text: this.module.interpreter
          .plainText(menu[index]?.styledText ?? "")
          .trim(),
      };
      if (this._run.behindLatest) {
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
    this._shownChoices = [];
    this._vm.choose(index);
    this.noteChoiceTaken(menu, index);
    this.checkpoint();
    this.notifyChosePathToContinue(option, made);
    this.continue();
  }

  clearChoices(reason: "leave choices" | "rollback cleanup") {
    const targets = this._shownChoices;
    this._shownChoices = [];
    void this.module.ui.text.change(reason, targets);
    for (const target of targets) {
      this.module.ui.image.clear(target);
      this.module.ui.unobserve("click", target);
      this.module.ui.hide(target);
    }
  }

  protected noteShownChoices(instructions: Instructions | null) {
    this._shownChoices = [...(instructions?.choices ?? [])];
  }

  jumpTo(address: ProgramAddress, withStartingValues = false) {
    this.discardOpenStoryLine();
    if (withStartingValues) {
      const plan = this.startPlan(this.jumpStartOf(address));
      this.resetStory(plan.seed);
      applyStartValues(this.story, plan);
      this._tunnelEndsAtBase = this.jumpEndsTunnelAtBase(address);
      this.placeStory(address, plan.args ?? []);
      return;
    }
    this.resetStory();
    this._tunnelEndsAtBase = this.jumpEndsTunnelAtBase(address);
    this.placeStory(address);
  }

  protected placeStory(address: ProgramAddress, args?: readonly Literal[]): void {
    if (this._positions.jumpTo(address, args)) {
      throw new Error(`Address not found: ${address}`);
    }
  }

  protected jumpEndsTunnelAtBase(address: ProgramAddress): boolean {
    const flow = this.root.branchAt(address) ?? this.root.sceneAt(address);
    return flow !== undefined && this.root.startsAwayFromStart(flow);
  }

  jumpToFlow(flow: string) {
    this.discardOpenStoryLine();
    const plan = this.startPlan(flow);
    this.resetStory(plan.seed);
    this._tunnelEndsAtBase = this.root.startsAwayFromStart(flow);
    startStoryAt(this.story, plan);
  }

  protected notifyHitBreakpoint() {
    const beat = this.stopAt("breakpoint");
    this._run.markHeld();
    this.connection.emit(
      GameHitBreakpointMessage.type.notification({
        location: this.getDocumentLocation(this._executingLocation),
        beat,
      }),
    );
  }

  protected notifyAwaitingInteraction(choices: boolean) {
    const location =
      this.lastExecutedScriptLocation() ?? this._executingLocation;
    this._awaiting = location;
    this.connection.emit(
      GameAwaitingInteractionMessage.type.notification({
        location: this.getDocumentLocation(location),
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
        location: this.getDocumentLocation(this._executingLocation),
      }),
    );
  }

  protected notifyClickedToContinue() {
    this.connection.emit(
      GameClickedToContinueMessage.type.notification({
        location: this.getDocumentLocation(this._executingLocation),
      }),
    );
  }

  protected notifyChosePathToContinue(
    option: DocumentLocation | null,
    made: { checkpoint: number; text: string } | null,
  ) {
    this.connection.emit(
      GameChosePathToContinueMessage.type.notification({
        location: this.getDocumentLocation(this._executingLocation),
        ...(option ? { option } : {}),
        ...(made ?? {}),
      }),
    );
  }

  protected notifyStarted() {
    this.connection.emit(GameStartedMessage.type.notification({}));
  }

  protected storyEnding(instructions: Instructions | null): StoryEnding | null {
    if (
      this._ending ||
      this._simulation === "simulating" ||
      this._state !== "running" ||
      Game.runs(this._vm.standing().status)
    ) {
      return null;
    }
    if (this._errorEnding) {
      return "error";
    }
    return instructions ? null : (this.endedAs() ?? "out");
  }

  protected endOnError() {
    if (
      this._errorEnding &&
      !this._ending &&
      this._state === "running" &&
      this._simulation !== "simulating"
    ) {
      this.endStory("error");
    }
  }

  protected showEndingOnPage(kind: StoryEnding | null) {
    if (
      kind &&
      !this.module.ui.initialLayoutsOpened &&
      initialLayouts(this).includes(TEXTSTREAM_LAYOUT)
    ) {
      openInitialLayouts(this, true);
    }
    this.module.ui.page.end(kind);
  }

  protected endResumedEnding() {
    const saved = this.endedAs();
    if (saved && !this._ending && this._state === "running") {
      this.endStory(saved);
    }
  }

  protected endStory(kind: StoryEnding) {
    const error =
      kind === "error" ? (this._errorEnding ?? this._savedErrorEnding) : null;
    this._ending = {
      kind,
      location:
        error?.location ??
        this.getLastExecutedDocumentLocation() ??
        this.documentLocationOf(this._positions.previous()) ??
        this.documentLocationOf(this._startAddress),
      ...(error ? { error } : {}),
    };
    this._announcedStop = true;
    this.module.ui.style.update("continue_indicator", { display: "none" });
    closeMenuAtEnd(this, this.module.ui.still);
    this.showEndingOnPage(kind);
    if (kind === "fin") {
      this.module.ui.openEnding();
    }
    this.connection.emit(GameFinishedMessage.type.notification(this._ending));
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
    const executed = this._runtimeState.pathsExecutedThisFrame;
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
        const uri = this.scriptUri(l[0]);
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
    const failed = this._simulation === "fail";
    return {
      simulateFlow: this._simulateFlow,
      simulateLocation:
        failed && this._simulateFlow != null
          ? (this.flowDocumentLocationOf(this._simulateFlow) ?? undefined)
          : undefined,
      startLocation:
        failed && this._startAddress != null
          ? (this.documentLocationOf(this._startAddress) ?? undefined)
          : undefined,
      executedLines,
      firstLocation: first ? this.getDocumentLocation(first) : undefined,
      lastLocation: last ? this.getDocumentLocation(last) : undefined,
      lastExecutedAddress: detailed ? lastAddress : undefined,
      conditions: detailed ? [...this._runtimeState.conditionsEncountered] : [],
      choices: [...this._runtimeState.choicesEncountered],
      state: this._state,
      restarted: this._restarted,
      simulation: this._simulation,
      simulationFailure:
        this._simulation === "fail" ? this._simulationFailure : undefined,
      route: this._previewRoute,
      history: this.history,
    };
  }

  previewRouteOf(route: RoutePlan, source?: ScriptSource): PreviewRoute {
    const lineOf = (address: ProgramAddress) => {
      const location = this.scriptLocationOf(address);
      return location ? { script: location[0], line: location[1] } : undefined;
    };
    const target =
      this.documentLocationOf(route.to) ?? this.lineLocation(this._program.uri, 0);
    const scene = this.flowDocumentLocationOf(route.from);
    const firstStep = route.steps.find(
      (step) => this.scriptLocationOf(step.address) !== undefined,
    );
    const start = scene
      ? { scene: route.from, location: scene }
      : {
          location:
            (firstStep && this.documentLocationOf(firstStep.address)) ??
            this.lineLocation(target.uri, 0),
        };
    const structures = new Map<number, ScriptStructure>();
    const structureOf =
      source &&
      ((script: number) => {
        let found = structures.get(script);
        if (!found) {
          found = source.structure(this.scriptUri(script));
          structures.set(script, found);
        }
        return found;
      });
    const pinned = this.pinnedOptions;
    const decisions: PreviewRouteDecision[] = [];
    const reported = routeDecisions(route, lineOf, structureOf, pinned);
    const forcedLines = this.forcedLinesOf(
      route,
      reported.find((decision) => decision.kind === "forced")?.override,
    );
    for (const decision of reported) {
      const location = decision.loop
        ? this.lineLocation(
            this.scriptUri(decision.loop.script),
            decision.loop.line,
          )
        : this.documentLocationOf(decision.site);
      if (!location) {
        continue;
      }
      const options: PreviewRouteOption[] = [];
      for (const option of decision.options ?? []) {
        const at = this.documentLocationOf(option.site);
        if (at) {
          options.push({
            location: at,
            text: option.text,
            offer: option.offer,
            ...(option.pinned ? { pinned: true as const } : {}),
          });
        }
      }
      const menu =
        decision.menu !== undefined
          ? this.documentLocationOf(decision.menu)
          : null;
      const unofferedPins: RoutePin[] = [];
      for (const { site, offer } of decision.unoffered ?? []) {
        const at = this.documentLocationOf(site);
        if (at) {
          unofferedPins.push({
            uri: at.uri,
            line: at.range.start.line,
            offer,
          });
        }
      }
      decisions.push({
        kind: decision.kind,
        location,
        text:
          decision.kind === "auto" || decision.kind === "pinned"
            ? (decision.option ?? "")
            : conditionText(
                source?.lineText(location.uri, location.range.start.line) ??
                  "",
              ),
        ...(decision.meeting !== undefined
          ? { meeting: decision.meeting }
          : {}),
        ...(decision.options ? { options } : {}),
        ...(menu ? { menu } : {}),
        ...(decision.notFollowed ? { notFollowed: true as const } : {}),
        ...(unofferedPins.length > 0 ? { unofferedPins } : {}),
        ...(decision.verdict !== undefined
          ? { verdict: decision.verdict }
          : {}),
        ...(decision.passes !== undefined ? { passes: decision.passes } : {}),
      });
    }
    return {
      start,
      target,
      decisions,
      valuesStart: route.from,
      ...(this.endsAtTunnelReturn(route) ? { tunnelEnds: true as const } : {}),
      ...(pinned.unresolved.length > 0
        ? { unresolvedPins: [...pinned.unresolved] }
        : {}),
      ...(forcedLines ? { forcedLines } : {}),
    };
  }

  protected forcedLinesOf(
    route: RoutePlan,
    override: number | undefined,
  ): Record<string, number[]> | undefined {
    const decision = override === undefined ? undefined : route.decisions[override];
    if (override === undefined || !decision) {
      return undefined;
    }
    const lineKeys = (address: ProgramAddress): string[] => {
      const at = this.scriptLocationOf(address);
      const keys: string[] = [];
      for (let line = at?.[1] ?? 0; at && line <= at[3]; line++) {
        keys.push(`${at[0]}:${line}`);
      }
      return keys;
    };
    const before = new Set<string>(lineKeys(decision.site));
    const after = new Set<string>();
    for (const step of route.steps) {
      for (const key of lineKeys(step.address)) {
        (step.decision < override ? before : after).add(key);
      }
    }
    const lines = new Map<number, number[]>();
    for (const key of after) {
      if (before.has(key)) {
        continue;
      }
      const [script, line] = key.split(":").map(Number) as [number, number];
      const list = lines.get(script) ?? [];
      list.push(line);
      lines.set(script, list);
    }
    if (lines.size === 0) {
      return undefined;
    }
    const ranges: Record<string, number[]> = {};
    for (const [script, list] of lines) {
      ranges[this.scriptUri(script)] = lineRanges(list);
    }
    return ranges;
  }

  protected endsAtTunnelReturn(route: RoutePlan): boolean {
    return route.to === this._plannedRoute?.to && this._routeTargetTunnelEnds;
  }

  protected lineLocation(uri: string, line: number): DocumentLocation {
    return {
      uri,
      range: {
        start: { line, character: 0 },
        end: { line, character: 0 },
      },
    };
  }

  static routeMenus(route: RoutePlan): RunMenu[] {
    const menus: RunMenu[] = [];
    for (const choice of route.choices) {
      const taken = choice.sources?.[choice.selected];
      if (choice.sources && taken !== undefined) {
        menus.push({ sources: [...choice.sources], taken });
      }
    }
    return menus;
  }

  runMenus(route: RunMenu[]): RunMenu[] {
    return [
      ...route,
      ...this._playedMenus.map((menu) => ({
        sources: [...menu.sources],
        taken: menu.taken,
      })),
    ];
  }

  runMeetings(menus: RunMenu[]): RunMeeting[] | null {
    const pinned = this.pinnedOptions;
    const counts = new Map<string, number>();
    const lines = new Map<string, Omit<RoutePin, "offer"> | null>();
    const lineOf = (source: string) => {
      let at = lines.get(source);
      if (at === undefined) {
        const location = this.documentLocationOf(Number(source));
        at = location
          ? { uri: location.uri, line: location.range.start.line }
          : null;
        lines.set(source, at);
      }
      return at;
    };
    const meetings: RunMeeting[] = [];
    for (const menu of menus) {
      let pin: RoutePin | undefined;
      const others: RoutePin[] = [];
      for (const source of menu.sources) {
        const at = lineOf(source);
        if (!at) {
          return null;
        }
        const offer = (counts.get(source) ?? 0) + 1;
        counts.set(source, offer);
        if (source === menu.taken) {
          pin = { ...at, offer };
        } else {
          others.push({ ...at, offer });
        }
      }
      for (const { source, offer } of pinnedNotOffered(
        pinned,
        menu.sources,
        counts,
      )) {
        const at = lineOf(source);
        if (at) {
          others.push({ ...at, offer });
        }
      }
      if (!pin) {
        return null;
      }
      meetings.push({ pin, others });
    }
    return meetings;
  }

  protected notifyExecuted(params: GameExecutedParams = this.executedParams()) {
    const beat = this._run.current;
    if (beat && !beat.executed && !this._run.behindLatest && this.recordsRun()) {
      beat.executed = params;
    }
    this.connection.emit(GameExecutedMessage.type.notification(params));
  }

  protected holdStop(reason: HeldStop["reason"]) {
    this._stop = {
      reason,
      beat: this._run.current,
      runMoves: this._run.moves,
      address: this._positions.previous(),
      location: this._executingLocation,
      queued: this.module.interpreter.hasQueuedBeats,
    };
  }

  protected notifyStepped() {
    const beat = this.stopAt("step");
    this.connection.emit(
      GameSteppedMessage.type.notification({
        location: this.getDocumentLocation(this._executingLocation),
        beat,
        history: this.history,
      }),
    );
  }

  getEvaluationContext(threadId?: number, frameId?: number, named?: string): any {
    return evaluationRecord(this.getEvaluationValues(threadId, frameId, named));
  }

  getEvaluationValues(
    threadId?: number,
    frameId?: number,
    named?: string,
  ): Map<string, unknown> {
    const context = new Map<string, unknown>();
    const read = (valueObj: InkObject | null) =>
      named === undefined
        ? this.getRuntimeValue(valueObj)
        : this.plainValue(valueObj);
    const keep = (valueObj: InkObject | null, value: unknown) =>
      named === undefined
        ? isEvaluable(value) && !this.isTableRecord(value)
        : valueObj instanceof ObjectValue || isEvaluable(value);
    const variableState = this.story.state.variablesState;
    const callStack = variableState.callStack;
    const thread =
      threadId != null ? callStack.ThreadWithIndex(threadId) : undefined;
    const selected = thread
      ? thread.callstack[frameId ?? thread.callstack.length - 1]
      : undefined;
    for (const name of variableState["_globalVariables"].keys()) {
      if (named !== undefined && name !== named) {
        continue;
      }
      const valueObj =
        selected && thread
          ? this.valueInFrame(thread, selected, name)
          : variableState.GetVariableWithName(name);
      const value = read(valueObj);
      if (keep(valueObj, value)) {
        context.set(name, value);
      }
    }
    const contextThread = selected && thread ? thread : callStack.currentThread;
    const contextElement =
      selected ?? callStack.currentThread.callstack[callStack.currentElementIndex];
    for (const scope of contextElement?.temporaryScopes ?? []) {
      for (const [name, scoped] of scope) {
        if (named !== undefined && name !== named) {
          continue;
        }
        const valueObj =
          scoped instanceof VariablePointerValue
            ? this.valueAtPointerInThread(contextThread, scoped)
            : scoped;
        const value = read(valueObj);
        if (keep(valueObj, value)) {
          context.set(name, value);
        } else {
          context.delete(name);
        }
      }
    }
    return context;
  }

  protected plainValue(
    valueObj: InkObject | null,
    within: ReadonlySet<InkObject> = new Set(),
  ): unknown {
    if (!(valueObj instanceof ObjectValue)) {
      return this.getRuntimeValue(valueObj);
    }
    const path = new Set(within).add(valueObj);
    const table = new Map<string, unknown>();
    for (const [key, entry] of valueObj.value ?? []) {
      if (entry instanceof ObjectValue && (path.has(entry) || path.size > 8)) {
        continue;
      }
      if (entry instanceof ObjectValue) {
        table.set(key, this.plainValue(entry, path));
        continue;
      }
      const plain =
        entry && typeof entry === "object" && "value" in entry
          ? entry.value
          : entry;
      if (isEvaluable(plain)) {
        table.set(key, plain);
      }
    }
    return table;
  }

  protected valueInFrame(
    thread: CallStack.Thread,
    element: CallStack.Element,
    name: string,
  ): InkObject | null {
    const scopes = element.temporaryScopes;
    for (let s = scopes.length - 1; s >= 0; s -= 1) {
      if (scopes[s]!.has(name)) {
        const scoped = scopes[s]!.get(name) ?? null;
        return scoped instanceof VariablePointerValue
          ? this.valueAtPointerInThread(thread, scoped)
          : scoped;
      }
    }
    const variableState = this.story.state.variablesState;
    const globalObj = variableState.GetGlobalVariableValue(name);
    return globalObj instanceof VariablePointerValue
      ? variableState.ValueAtVariablePointer(globalObj)
      : globalObj;
  }

  isTableRecord(value: unknown): boolean {
    return (
      typeof value === "object" && value != null && this._tableRecords.has(value)
    );
  }

  protected _storyGlobals?: { root: unknown; names: Set<string> };

  protected storyGlobalNames(): Set<string> {
    const root = this.root;
    if (this._storyGlobals?.root !== root) {
      const names = new Set<string>();
      for (const uri of Object.keys(this._program.scripts ?? {})) {
        for (const chunk of root?.declarations(uri)?.arrays.chunks ?? []) {
          for (const name of globalsDeclaredBy(root!, chunk)) {
            names.add(name);
          }
        }
      }
      this._storyGlobals = { root, names };
    }
    return this._storyGlobals.names;
  }

  getVarVariables(): Variable[] {
    return this.globalVariables(true);
  }

  getBuiltinVariables(): Variable[] {
    return this.globalVariables(false);
  }

  protected globalVariables(story: boolean): Variable[] {
    const variables: Variable[] = [];
    const variableState = this.story.state.variablesState;
    const declared = this.storyGlobalNames();
    for (const name of variableState["_globalVariables"].keys()) {
      if (name.indexOf("$") > 0 || declared.has(name) !== story) {
        continue;
      }
      const globalObj = variableState.GetGlobalVariableValue(name);
      const valueObj =
        globalObj instanceof VariablePointerValue
          ? variableState.ValueAtVariablePointer(globalObj)
          : globalObj;
      const value = this.getRuntimeValue(valueObj);
      if (value !== undefined) {
        variables.push(
          this.getVariableInfo(
            name,
            value,
            {
              kind: "data",
              visibility: "public",
            },
            undefined,
            story ? { scope: "vars", path: [name] } : undefined,
          ),
        );
      }
    }
    return variables;
  }

  getDefineVariables(): Variable[] {
    const variables: Variable[] = [];
    for (const [type, structs] of Object.entries(this.context)) {
      if (type !== "system") {
        variables.push(
          this.getVariableInfo(type, structs, {
            kind: "interface",
            visibility: "public",
          }),
        );
      }
    }
    return variables;
  }

  protected tempFrame(threadId?: number, frameId?: number) {
    const callStack = this.story.state.variablesState.callStack;
    const thread =
      threadId != null
        ? callStack.ThreadWithIndex(threadId)
        : callStack.currentThread;
    const frameIndex =
      frameId ??
      (threadId != null && thread
        ? thread.callstack.length - 1
        : callStack.currentElementIndex);
    return { thread, frameIndex, element: thread?.callstack[frameIndex] };
  }

  setVariable(
    scope: "vars" | "temps",
    name: string,
    text: string,
    threadId?: number,
    frameId?: number,
  ): Variable {
    const value = this.literalValue(text);
    const variableState = this.story.state.variablesState;
    if (scope === "vars") {
      if (
        name.includes("$") ||
        !variableState.GlobalVariableExistsWithName(name)
      ) {
        throw new Error(`${name} is not a story value.`);
      }
      variableState.SetGlobal(name, value);
    } else {
      const scopes = this.tempFrame(threadId, frameId).element?.temporaryScopes ?? [];
      const held = name.includes("$")
        ? undefined
        : scopes.findLast((scoped) => scoped.has(name));
      if (!held) {
        throw new Error(`${name} is not a local value in this frame.`);
      }
      if (held.get(name) instanceof VariablePointerValue) {
        throw new Error(`Change ${name} where it is declared.`);
      }
      held.set(name, value);
    }
    return this.getVariableInfo(name, this.getRuntimeValue(value), {
      kind: "data",
      visibility: scope === "vars" ? "public" : "private",
    });
  }

  setChildVariable(varRef: number, key: string, text: string): Variable {
    const origin = this._objectVariableOrigins.get(varRef);
    if (!origin) {
      throw new Error("Only story and local values can be changed.");
    }
    const value = this.literalValue(text);
    let table: unknown = this.originValue(origin);
    for (const field of origin.path.slice(1)) {
      table =
        table instanceof ObjectValue
          ? (table.value as Map<string, InkObject>).get(field)
          : undefined;
    }
    const where = origin.path.join(".");
    if (!(table instanceof ObjectValue)) {
      throw new Error(`${where} is no longer a table.`);
    }
    const entries = table.value as Map<string, InkObject>;
    if (!entries.has(key)) {
      throw new Error(`${key} is not in ${where}.`);
    }
    if (table.isFrozen) {
      throw new Error(`${where} is read-only.`);
    }
    const variableState = this.story.state.variablesState;
    variableState.WriteBarrier(table);
    if (value instanceof NullValue) {
      entries.delete(key);
    } else {
      entries.set(key, value);
    }
    if (variableState.reactiveDepsEnabled) {
      variableState.recordReactiveTableChange(entries);
    }
    return this.getVariableInfo(key, this.getRuntimeValue(value), {
      kind: "property",
      visibility: "public",
    });
  }

  protected literalValue(text: string) {
    const parsed = parseLiteral(text);
    if (!parsed.ok) {
      throw new Error(
        `${parsed.error.charAt(0).toUpperCase()}${parsed.error.slice(1)}.`,
      );
    }
    return valueOfLiteral(parsed.value);
  }

  protected originValue(origin: VariableOrigin): InkObject | null {
    const name = origin.path[0]!;
    const variableState = this.story.state.variablesState;
    if (origin.scope === "vars") {
      const globalObj = variableState.GetGlobalVariableValue(name);
      return globalObj instanceof VariablePointerValue
        ? variableState.ValueAtVariablePointer(globalObj)
        : globalObj;
    }
    const { thread, element } = this.tempFrame(origin.threadId, origin.frameId);
    const held = element?.temporaryScopes.findLast((scoped) => scoped.has(name));
    const scoped = held?.get(name) ?? null;
    return scoped instanceof VariablePointerValue && thread
      ? this.valueAtPointerInThread(thread, scoped)
      : scoped;
  }

  getTempVariables(threadId?: number, frameId?: number): Variable[] {
    const variables: Variable[] = [];
    const { thread, frameIndex, element: contextElement } = this.tempFrame(
      threadId,
      frameId,
    );
    const programScope = this.story.debugFrames(thread?.threadIndex ?? 0)?.[
      frameIndex
    ]?.scope;
    const scopes = contextElement?.temporaryScopes ?? [];
    const seen = new Set<string>();
    for (let s = scopes.length - 1; s >= 0; s -= 1) {
      for (const [name, scoped] of scopes[s]!.entries()) {
        if (!name.includes("$") && !seen.has(name)) {
          seen.add(name);
          const valueObj =
            scoped instanceof VariablePointerValue && thread
              ? this.valueAtPointerInThread(thread, scoped)
              : scoped;
          const value = this.getRuntimeValue(valueObj);
          const scopePath = programScope;
          if (value !== undefined) {
            variables.push(
              this.getVariableInfo(
                name,
                value,
                {
                  kind: "data",
                  visibility: "private",
                },
                scopePath,
                { scope: "temps", threadId, frameId, path: [name] },
              ),
            );
          }
        }
      }
    }
    return variables;
  }

  protected valueAtPointerInThread(
    thread: CallStack.Thread,
    pointer: VariablePointerValue,
  ): InkObject | null {
    const variableState = this.story.state.variablesState;
    const visited = new Set<VariablePointerValue>();
    let at: VariablePointerValue = pointer;
    while (!visited.has(at)) {
      visited.add(at);
      if (at.isClosed) {
        return at.closedValue;
      }
      const name = at.variableName;
      const contextIndex =
        at.contextIndex === -1 ? thread.callstack.length : at.contextIndex;
      const scopes = thread.callstack[contextIndex - 1]?.temporaryScopes;
      let found: InkObject | null | undefined;
      if (scopes && name !== null) {
        const scopeIndex = at.scopeIndex;
        if (scopeIndex >= 0 && scopes[scopeIndex]?.has(name)) {
          found = scopes[scopeIndex]!.get(name) ?? null;
        } else {
          for (let s = scopes.length - 1; s >= 0 && found === undefined; s -= 1) {
            if (scopes[s]!.has(name)) {
              found = scopes[s]!.get(name) ?? null;
            }
          }
        }
      }
      if (found === undefined) {
        return at.contextIndex <= 0
          ? variableState.GetVariableWithName(name, 0)
          : null;
      }
      if (!(found instanceof VariablePointerValue)) {
        return found;
      }
      at = found;
    }
    return null;
  }

  getChildVariables(varRef: number): Variable[] {
    const variables: Variable[] = [];
    const value = this._objectVariableRefMap.get(varRef);
    if (typeof value === "object" && Array.isArray(value)) {
      value.forEach((v, index) => {
        variables.push(
          this.getVariableInfo(index.toString(), v, {
            kind: "property",
            visibility: "public",
          }),
        );
      });
    } else if (typeof value === "object" && value) {
      const tableKeys = this._tableRecords.get(value);
      const record = value as Record<string, unknown>;
      const origin = tableKeys ? this._objectVariableOrigins.get(varRef) : undefined;
      for (const k of tableKeys ?? Object.keys(record)) {
        if (tableKeys || !k.startsWith("$")) {
          variables.push(
            this.getVariableInfo(
              k,
              record[k],
              {
                kind: "property",
                visibility: "public",
              },
              undefined,
              origin ? { ...origin, path: [...origin.path, k] } : undefined,
            ),
          );
        }
      }
    } else {
      variables.push(
        this.getVariableInfo("", value, {
          kind: "property",
          visibility: "public",
        }),
      );
    }
    return variables;
  }

  getValueVariables(value: any): Variable[] {
    const variables: Variable[] = [];
    variables.push(
      this.getVariableInfo("", value, {
        kind: "property",
        visibility: "public",
      }),
    );
    return variables;
  }

  getRuntimeValue(valueObj: InkObject | null): unknown | undefined {
    if (valueObj && "value" in valueObj) {
      if (valueObj instanceof ObjectValue) {
        return this.getTableRecord(valueObj);
      }
      return valueObj.value;
    }
    return undefined;
  }

  getTableRecord(table: ObjectValue): Record<string, unknown> {
    const record: Record<string, unknown> = Object.create(null);
    const entries = table.value ?? new Map<string, unknown>();
    const keys: string[] = [];
    for (let i = 1; entries.get(String(i)) != null; i += 1) {
      keys.push(String(i));
    }
    const arrayLength = keys.length;
    for (const key of entries.keys()) {
      const index = Number(key);
      const inArray =
        Number.isInteger(index) &&
        index >= 1 &&
        index <= arrayLength &&
        String(index) === key;
      if (!inArray) {
        keys.push(key);
      }
    }
    this._tableRecords.set(record, keys);
    for (const [key, entry] of entries) {
      record[key] =
        entry instanceof ObjectValue
          ? entry
          : entry && typeof entry === "object" && "value" in entry
            ? entry.value
            : entry;
    }
    return record;
  }

  getVariableInfo(
    name: string,
    value: unknown,
    presentationHint?: VariablePresentationHint,
    scopePath?: string,
    origin?: VariableOrigin,
  ): Variable {
    if (value instanceof ObjectValue) {
      value = this.getTableRecord(value);
    }
    let variablesReference = 0;
    if (typeof value === "object" && value != null) {
      variablesReference = this._nextObjectVariableRef;
      this._objectVariableRefMap.set(variablesReference, value);
      if (origin && this.isTableRecord(value)) {
        this._objectVariableOrigins.set(variablesReference, origin);
      }
      this._nextObjectVariableRef++;
    }
    const indexedVariables =
      typeof value === "object" && value != null && Array.isArray(value)
        ? value.length
        : 0;
    const namedVariables =
      typeof value === "object" && value != null && !Array.isArray(value)
        ? Object.keys(value).length
        : 0;
    const isTable = this.isTableRecord(value);
    const displayValue =
      value === undefined
        ? "undefined"
        : value === null
          ? "null"
          : isTable
            ? Object.keys(value as object).length > 0
              ? "{...}"
              : "{}"
            : typeof value === "object"
            ? Array.isArray(value)
              ? `[${value.length}]`
              : Object.keys(value).filter((k) => !k.startsWith("$")).length > 0
                ? "{...}"
                : "{}"
            : JSON.stringify(value);
    const displayType =
      value === undefined
        ? "undefined"
        : value === null
          ? "null"
          : isTable
            ? "object"
            : typeof value === "object"
            ? Array.isArray(value)
              ? `array`
              : "$type" in value && typeof value.$type === "string"
                ? value.$type
                : "object"
            : typeof value;
    return {
      scopePath,
      name,
      value: displayValue,
      type: displayType,
      variablesReference,
      indexedVariables,
      namedVariables,
      presentationHint,
    };
  }

  clearVariableReferences() {
    this._objectVariableRefMap.clear();
    this._objectVariableOrigins.clear();
    this._nextObjectVariableRef = 2000;
  }

  getThreads(): Thread[] {
    const threads: Thread[] = [];
    const callStack = this.story.state.callStack;
    const ranAddress = this.lastExecutedAddress();
    for (const thread of callStack._threads) {
      const threadId = thread.threadIndex;
      const name = this.story.debugFrames(threadId, ranAddress)?.at(-1)?.name;
      threads.push({
        id: threadId,
        name: name || "<unknown thread>",
      });
    }
    return threads;
  }

  protected getProgramStackTrace(
    program: ProgramStory,
    threadId: number,
    startFrame: number,
    levels?: number,
  ): { stackFrames: StackFrame[]; totalFrames: number } {
    const stackFrames: StackFrame[] = [];
    const allFrames = program.debugFrames(
      threadId,
      this.lastExecutedAddress(),
    );
    if (!allFrames) {
      return { stackFrames, totalFrames: 0 };
    }
    const frames = allFrames.slice(0, this.visibleFrameCount(allFrames));
    const top = frames.length - 1 - Math.max(0, startFrame);
    const bottom = levels ? Math.max(0, top - levels + 1) : 0;
    const ran =
      this._executingLocation && this._executingLocation[0] >= 0
        ? this._executingLocation
        : this.lastExecutedScriptLocation();
    const current =
      threadId === program.state.callStack.currentThread.threadIndex;
    const awaiting = current ? this._awaiting : null;
    const endedAt = current ? (this._ending?.location ?? null) : null;
    for (let i = top; i >= bottom; i--) {
      const f = frames[i]!;
      const location =
        (i === frames.length - 1 ? awaiting : null) ??
        this.scriptLocationOf(f.address >= 0 ? f.address : undefined) ??
        ran;
      const isFunction = f.type == PushPopType.Function;
      stackFrames.push({
        id: i,
        name: f.name || (isFunction ? "<unknown function>" : "<unknown tunnel>"),
        moduleId: isFunction ? "function" : "tunnel",
        presentationHint: "normal",
        location:
          (i === frames.length - 1 ? endedAt : null) ??
          this.getDocumentLocation(location),
      });
    }
    return { stackFrames, totalFrames: frames.length };
  }

  getStackTrace(
    threadId: number,
    startFrame: number = 0,
    levels?: number,
  ): { stackFrames: StackFrame[]; totalFrames: number } {
    return this.getProgramStackTrace(this.story, threadId, startFrame, levels);
  }

  protected Error(
    message: string,
    type: ErrorType,
    location: ScriptLocation | null = this._executingLocation,
  ) {
    if (type === ErrorType.Error) {
      this._runtimeErrorsReported += 1;
    }
    if (this._replaying) {
      this._routeErrors.push({
        at: this._checkpoints.length,
        error: { message, type, location: this.getDocumentLocation(location) },
      });
      return;
    }
    const documentLocation = this.getDocumentLocation(location);
    this.connection.emit(
      GameEncounteredRuntimeErrorMessage.type.notification({
        message,
        type,
        location: documentLocation,
        state: this._state,
      }),
    );
    if (
      type === ErrorType.Error &&
      this._state === "running" &&
      this._simulation !== "simulating" &&
      !this._ending &&
      !this._errorEnding
    ) {
      this._errorEnding = { message, location: documentLocation };
      if (this._vm.standing().status === "ready") {
        this._vm.end();
      }
      if (!this._stepping) {
        this.endStory("error");
      }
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
    if (this._simulation === "success") {
      this.continue(true);
      return;
    }
    this.module.interpreter.clearQueuedBeats();
    this._startAddress = previewAddress;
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
    this._executingAddress = null;
    this._executingLocation = [-1, -1, -1, -1, -1];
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
      this._coordinator = null;
    }
    const executed = this.executedParams();
    this._previewShowsBeat = held?.instructions != null;
    this._previewShownDescription =
      held?.instructions != null ? describeShownBeat(held.instructions) : null;
    const gate = this.module.assets.gatePreviewBeat(
      held?.instructions ?? null,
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
    this._runtimeState = new RuntimeState();
    this._startAddress = null;
    this._previewFrom = undefined;
    this._previewAddress = undefined;
    this._simulation = undefined;
    this._simulationFailure = undefined;
    this.simulateFlow = undefined;
    this._previewRoute = undefined;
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
    this.module.ui.style.update("continue_indicator", { display: "none" });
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
    this.showEndingOnPage(ending?.kind ?? null);
    if (!ending) {
      return;
    }
    this.module.ui.style.update("continue_indicator", { display: "none" });
    closeMenuAtEnd(this, true);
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
    this._checkpoints.truncate(this._checkpoints.length - 1);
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
    this._coordinator = null;
    if (instructions) {
      this._coordinator = new Coordinator(
        this,
        instructions,
        playId != null ? { playId, played: () => this.beatPlayed() } : undefined,
      );
      if (playId != null) {
        this._beatPlay = { id: playId, coordinator: this._coordinator };
      }
      this.noteShownChoices(instructions);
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
    const location = this.lastExecutedScriptLocation();
    return location ? this.getDocumentLocation(location) : null;
  }

  protected lastExecutedAddress(): ProgramAddress | undefined {
    return this._runtimeState.pathsExecutedThisFrame
      .toArray()
      .findLast(
        (entry): entry is ProgramAddress =>
          typeof entry === "number" &&
          this.scriptLocationOf(entry) !== undefined,
      );
  }

  protected lastExecutedScriptLocation(): ScriptLocation | null {
    const lastExecuted = this.lastExecutedAddress();
    return lastExecuted != null
      ? (this.scriptLocationOf(lastExecuted) ?? null)
      : null;
  }

  scriptLocationOf(
    address: ProgramAddress | null | undefined,
  ): ScriptLocation | undefined {
    return Game.scriptLocationIn(
      this._scripts,
      this._locator,
      address,
    );
  }

  documentLocationOf(
    address: ProgramAddress | null | undefined,
  ): DocumentLocation | null {
    const location = this.scriptLocationOf(address);
    return location ? this.getDocumentLocation(location) : null;
  }

  getDocumentLocation(location: ScriptLocation | null | undefined) {
    return Game.documentLocation(this._program, this._scripts, location);
  }

  protected scriptUri(scriptIndex: number | undefined) {
    return scriptIndex != null
      ? (this._scripts[scriptIndex] ?? this._program.uri)
      : this._program.uri;
  }

  protected static scriptLocationIn(
    scripts: readonly string[],
    locator: ProgramLocator,
    address: ProgramAddress | null | undefined,
  ): ScriptLocation | undefined {
    if (address == null) {
      return undefined;
    }
    const location = locator.locationOf(address);
    if (location) {
      const script = scripts.indexOf(location.uri);
      return [
        script < 0 ? 0 : script,
        location.startLine,
        location.startColumn,
        location.endLine,
        location.endColumn,
      ];
    }
    return undefined;
  }

  flowDocumentLocationOf(flow: string): DocumentLocation | null {
    const program = this._program;
    const location =
      program.knotLocations?.[flow] ||
      program.functionLocations?.[flow] ||
      program.sceneLocations?.[flow] ||
      program.branchLocations?.[flow];
    return location ? this.getDocumentLocation(location) : null;
  }

  static documentLocation(
    program: SparkProgram,
    scripts: string[],
    location: ScriptLocation | null | undefined,
  ): DocumentLocation {
    const [scriptIndex, startLine, startColumn, endLine, endColumn] =
      location || [];
    const uri =
      scriptIndex != null ? (scripts[scriptIndex] ?? program.uri) : program.uri;
    return {
      uri,
      range: {
        start: {
          line: startLine ?? 0,
          character: startColumn ?? 0,
        },
        end: {
          line: endLine ?? 0,
          character: endColumn ?? 0,
        },
      },
    };
  }

}
