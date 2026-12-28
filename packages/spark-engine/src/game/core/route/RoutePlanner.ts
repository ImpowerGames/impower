import {
  TOP_LEVEL_START,
  type ProgramAddress,
} from "@impower/sparkdown/src/compiler/types";
import { chunkOfAddress } from "@impower/sparkdown/src/program/ProgramChunk";
import { optionGatesOf } from "@impower/sparkdown/src/program/optionGatesOf";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { StartSetting } from "@impower/sparkdown/src/program/startingValueLiterals";
import {
  lastSearchStats,
  pinnedOptionsOf,
  routeVerdicts,
  runAhead,
  showsBeatAhead,
  type LevelZeroStore,
  type PinnedOptions,
  type RoutePin,
  type RoutePlan,
  type RouteStep,
  type RunAhead,
  type SimulationError,
} from "@impower/sparkdown/src/route";
import type { Standing, Vm, VmCounts } from "@impower/sparkdown/src/vm";
import type { InterpreterModule } from "../../modules/interpreter/classes/InterpreterModule";
import type { CheckpointStore, StoredCheckpoint } from "../classes/CheckpointStore";
import type { SimulationFailure } from "../classes/messages/GameExecutedMessage";
import type { StartingDisplayMode } from "../classes/messages/SetStartingDisplayModeMessage";
import { RuntimeState } from "../classes/RuntimeState";
import { ErrorType } from "../enums/ErrorType";
import type { BeatPresenter } from "../execution/BeatPresenter";
import type { StoryRunner, TargetArrival } from "../execution/StoryRunner";
import type { ProgramView } from "../program/ProgramView";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { GameContext } from "../types/GameContext";
import type { GameEnding } from "../types/GameEnding";
import type { Instructions } from "../types/Instructions";
import type { PreviewRoute, ScriptSource } from "../types/PreviewRoute";
import type { RouteResumption } from "../types/RouteResumption";
import { storyRuns } from "../utils/storyRuns";
import {
  findKeptStep,
  followsKeptRoute,
  sameChunksSince,
  type KeptRoute,
} from "./keptRoute";
import { LevelZeroWorks } from "./LevelZeroWorks";
import { planGameRoute, type RouteBudget } from "./planGameRoute";
import { previewRouteOf } from "./PreviewRoutePresenter";
import { endingAhead } from "./routeEnding";
import { resumptionOf } from "./routeResumePoints";
import { routeSearchFailure, searchErrorsIn } from "./routeSearchFailure";
import { TargetWatch } from "./TargetWatch";

export type Simulation = "none" | "simulating" | "success" | "fail";

interface OptionsAt {
  readonly root: ProgramRoot;
  readonly pins: readonly RoutePin[];
  readonly value: PinnedOptions;
}

const optionsAt = (
  held: OptionsAt | undefined,
  root: ProgramRoot,
  pins: readonly RoutePin[],
  gatesOf?: Parameters<typeof pinnedOptionsOf>[2],
): OptionsAt =>
  held && held.root === root && held.pins === pins
    ? held
    : {
        root,
        pins,
        value: pinnedOptionsOf(
          pins,
          (uri, line) => root.optionAt(uri, line),
          gatesOf,
        ),
      };

type ChoiceKeys = Pick<RoutePlan, "pins" | "played">;

const sameChoiceKeys = (a: ChoiceKeys, b: ChoiceKeys): boolean =>
  (a.pins ?? "") === (b.pins ?? "") && (a.played ?? "") === (b.played ?? "");

interface RouteError {
  at: number;
  error: SimulationError;
}

export interface RouteCheckpointMeta {
  readonly cursor: number;
  readonly shown: Instructions | undefined;
  readonly taken: number | undefined;
}

export interface RouteCheckpointMark {
  readonly meta: RouteCheckpointMeta | undefined;
  readonly errors: readonly RouteError[];
}

export interface ExpectedStep {
  address?: ProgramAddress;
  index?: number;
  maxCheckpoint?: number;
}

export interface PlannerHost {
  readonly interpreter: Pick<InterpreterModule, "hasQueuedBeats" | "requeue">;
  readonly checkpoints: CheckpointStore<RouteCheckpointMark, KeptRoute>;
  readonly system: GameContext["system"];
  readonly beats: Pick<
    BeatPresenter,
    | "linesGathered"
    | "playNext"
    | "readsAhead"
    | "showSimulatedScreenLine"
    | "startingDisplayMode"
  >;
  readonly startPlans: (from: string) => StartSetting;
  startPlanKey(from: string): string;
  resetModules(): void;
  replayStarted(): void;
  replayEnded(): void;
  restoreCheckpoint(index: number): boolean;
  checkpoint(): void;
  play(): void;
}

export class RoutePlanner {
  protected readonly _vm: Vm;

  protected readonly _view: ProgramView;

  protected readonly _runner: Pick<
    StoryRunner,
    | "beginReplay"
    | "callDepthLimit"
    | "discardOpenStoryLine"
    | "endedAs"
    | "endInError"
    | "forgetExecuted"
    | "forgetTunnelEnd"
    | "jumpTo"
    | "jumpToFlow"
    | "lastExecutedDocumentLocation"
    | "runtimeState"
    | "storyEndedAt"
    | "tunnelAtBase"
    | "tunnelEndedAt"
    | "tunnelsFrom"
  >;

  protected readonly _host: PlannerHost;

  protected _startFrom?: { file: string; line: number };
  get startFrom() {
    return this._startFrom;
  }

  protected _startAddress?: ProgramAddress | null;
  get startAddress() {
    return this._startAddress;
  }
  set startAddress(address) {
    this._startAddress = address;
  }

  consoleOpen?: boolean;

  protected _simulateFlow?: string | null;
  get simulateFlow() {
    return this._simulateFlow;
  }
  set simulateFlow(value) {
    this._simulateFlow = value;
    this._runner.tunnelsFrom(value);
  }

  protected _simulation?: Simulation;
  get simulation() {
    return this._simulation;
  }
  set simulation(value) {
    this._simulation = value;
  }
  get simulating(): boolean {
    return this._simulation === "simulating";
  }

  protected _simulationFailure?: SimulationFailure;
  get simulationFailure() {
    return this._simulationFailure;
  }
  set simulationFailure(value) {
    this._simulationFailure = value;
  }

  protected _replaying = false;
  get replaying(): boolean {
    return this._replaying;
  }

  protected _routePins: readonly RoutePin[] = [];
  get routePins(): readonly RoutePin[] {
    return this._routePins;
  }
  set routePins(pins: readonly RoutePin[]) {
    this._routePins = pins;
  }

  protected _pinnedOptions?: OptionsAt;

  protected _playedChoices: readonly RoutePin[] = [];
  get playedChoices(): readonly RoutePin[] {
    return this._playedChoices;
  }
  set playedChoices(played: readonly RoutePin[]) {
    this._playedChoices = played;
  }

  protected _playedOptions?: OptionsAt;

  protected _plannedRoute: RoutePlan | null = null;
  get plannedRoute(): RoutePlan | null {
    return this._plannedRoute;
  }

  protected _plannedRouteChangeId?: number;

  protected _plannedRouteRoot?: ProgramRoot;

  protected _plannedRouteStart?: string;

  protected _plannedRouteDisplayMode?: StartingDisplayMode;

  protected _plannedRouteStepMap: Map<string, number> | null = null;

  protected _plannedRouteStepCursor = 0;

  protected _routeCheckpoints = new Map<number, RouteCheckpointMeta>();

  protected readonly _levelZeroWorks: LevelZeroWorks;

  protected readonly _targetWatch: TargetWatch;
  get routeTargetWrote(): boolean | undefined {
    return this._targetWatch.wrote;
  }
  get routeTargetVisits(): string | undefined {
    return this._targetWatch.visits;
  }

  protected _routeUnrepeatable?: boolean;
  get routeUnrepeatable(): boolean | undefined {
    return this._routeUnrepeatable;
  }

  protected _routeTargetShows?: boolean;
  get routeTargetShows(): boolean | undefined {
    return this._routeTargetShows;
  }

  protected _routeTargetEnding: GameEnding | null = null;
  get routeTargetEnding(): GameEnding | null {
    return this._routeTargetEnding;
  }

  protected _routeTargetTunnelEnds = false;

  protected _routeErrors: RouteError[] = [];

  protected _searchErrors?: SimulationError[];

  protected _routeDecisionsFrom: number | null = null;

  protected _routeCursorAddress: ProgramAddress | null = null;

  protected _linesBeforeTarget = 0;

  protected _shownBeat?: Instructions;

  protected _previewRoute?: PreviewRoute;
  get previewRoute(): PreviewRoute | undefined {
    return this._previewRoute;
  }
  set previewRoute(route: PreviewRoute | undefined) {
    this._previewRoute = route;
  }

  constructor(
    vm: Vm,
    view: ProgramView,
    runner: RoutePlanner["_runner"],
    host: PlannerHost,
  ) {
    this._vm = vm;
    this._view = view;
    this._runner = runner;
    this._host = host;
    this._levelZeroWorks = new LevelZeroWorks(vm, view);
    this._targetWatch = new TargetWatch(vm);
  }

  setStartFrom(
    startFrom: { file: string; line: number; address?: ProgramAddress },
    beat: "first" | "last" = "first",
  ) {
    this._startFrom = startFrom;
    this._startAddress =
      startFrom.address ??
      this._view.locator.addressAt(startFrom.file, startFrom.line, { beat }) ??
      TOP_LEVEL_START;
    const trueLocation = this._view.locationOf(this._startAddress);
    if (trueLocation) {
      this._startFrom = {
        file: trueLocation.uri,
        line: trueLocation.startLine,
      };
      return this._startFrom;
    }
    return null;
  }

  forgetRoute(): void {
    this._startAddress = null;
    this._simulation = undefined;
    this._simulationFailure = undefined;
    this.simulateFlow = undefined;
    this.consoleOpen = undefined;
    this._previewRoute = undefined;
  }

  get reachedTarget(): boolean {
    return (
      this._startAddress != null &&
      this._runner.runtimeState.pathsExecutedThisFrame.has(this._startAddress)
    );
  }

  get recordsExecuted(): boolean {
    return this._routeDecisionsFrom !== null;
  }

  get awaitsStep(): boolean {
    const route = this._plannedRoute;
    return route !== null && this._plannedRouteStepCursor < route.steps.length;
  }

  get watchesAfter(): ProgramAddress | null {
    const steps = this._plannedRoute?.steps;
    return steps && this._plannedRouteStepCursor <= steps.length - 2
      ? steps[steps.length - 2]!.address
      : null;
  }

  get pinnedOptions(): PinnedOptions {
    const root = this._view.root;
    this._pinnedOptions = optionsAt(
      this._pinnedOptions,
      root,
      this._routePins,
      (option) => optionGatesOf(root, option),
    );
    return this._pinnedOptions.value;
  }

  get playedOptions(): PinnedOptions {
    this._playedOptions = optionsAt(
      this._playedOptions,
      this._view.root,
      this._playedChoices,
    );
    return this._playedOptions.value;
  }

  get routeErrors(): SimulationError[] {
    return this._searchErrors ?? this._routeErrors.map((e) => e.error);
  }

  noteError(
    message: string,
    type: ErrorType,
    location: DocumentLocation,
  ): void {
    this._routeErrors.push({
      at: this._host.checkpoints.length,
      error: { message, type, location },
    });
  }

  searchErrors(): SimulationError[] {
    return searchErrorsIn(this._view);
  }

  previewRouteOf(route: RoutePlan, source?: ScriptSource): PreviewRoute {
    return previewRouteOf(
      this._view,
      route,
      this.pinnedOptions,
      route.to === this._plannedRoute?.to && this._routeTargetTunnelEnds,
      source,
      this.playedOptions,
    );
  }

  static planRoute(
    ...search: Parameters<typeof planGameRoute>
  ): RoutePlan | null {
    return planGameRoute(...search);
  }

  searchRoute(
    from: string,
    to: ProgramAddress,
    budget?: RouteBudget,
  ): RoutePlan | null {
    return RoutePlanner.planRoute(this._vm, this._view.root, from, to, {
      callDepthLimit: this._runner.callDepthLimit,
      ...budget,
    });
  }

  simulate(): void {
    this._simulation = "simulating";
    this._simulationFailure = undefined;
    const to = this._startAddress;
    if (to == null) {
      this._simulation = "fail";
      this._simulationFailure = this.describeFailedRouteSearch(to);
      return;
    }
    const budget = {
      callerResetsStory: true,
      startPlans: this._host.startPlans,
      pins: this.pinnedOptions,
      played: this.playedOptions,
    };
    let route = null;
    for (const from of this._view.routeStartsOf(to)) {
      route = this.searchRoute(from, to, budget);
      if (route || lastSearchStats.endReason !== "exhausted") {
        break;
      }
    }
    if (route) {
      this.simulateRoute(route, 0);
    } else {
      this._simulation = "fail";
      this.simulateFlow = this._view.jumpStartOf(to);
      this._simulationFailure = this.describeFailedRouteSearch(to);
      this._searchErrors = this.searchErrors();
    }
  }

  describeFailedRouteSearch(
    to: ProgramAddress | null | undefined,
  ): SimulationFailure {
    return routeSearchFailure(this._view, to);
  }

  loseTargetWatch(): void {
    this._targetWatch.lose();
  }

  routeOfProgram(): RoutePlan | undefined {
    const route = this._plannedRoute;
    return route &&
      this._plannedRouteRoot === this._view.root &&
      this._simulation === "success"
      ? route
      : undefined;
  }

  protected countedSince(counted: VmCounts): boolean {
    const now = this._vm.counts();
    return (
      now.draws !== counted.draws || now.ambientReads !== counted.ambientReads
    );
  }

  stepCheckpoint(seq: string, expected?: ExpectedStep): number | null {
    const steps = this._plannedRoute?.steps;
    const index = steps && this.stepIndexOf(steps, seq, expected?.index);
    const step = index == null ? undefined : steps?.[index];
    if (
      step?.checkpoint == null ||
      (expected?.address != null && step.address !== expected.address) ||
      (expected?.maxCheckpoint != null &&
        step.checkpoint > expected.maxCheckpoint)
    ) {
      return null;
    }
    const snapshot = this._host.checkpoints.snapshotOf(step.checkpoint);
    return snapshot !== undefined && this._vm.canSaveAt(snapshot)
      ? step.checkpoint
      : null;
  }

  protected stepIndexOf(
    steps: readonly RouteStep[],
    seq: string,
    index?: number,
  ): number | undefined {
    if (index != null) {
      return steps[index]?.seq === seq ? index : undefined;
    }
    this._plannedRouteStepMap ??= new Map(
      steps.map((step, i) => [step.seq, i]),
    );
    return this._plannedRouteStepMap.get(seq);
  }

  newestCheckpoint(): StoredCheckpoint | null {
    const checkpoint = this._host.checkpoints.checkpointAt(-1);
    return checkpoint && this._vm.canSaveAt(checkpoint.snapshot)
      ? checkpoint
      : null;
  }

  noteShown(instructions: Instructions): void {
    this._shownBeat = instructions;
  }

  noteCheckpoint(): void {
    const length = this._host.checkpoints.length;
    this.forgetCheckpointsFrom(this.simulating ? length : length - 1);
    if (length > 0 && this.simulating) {
      this._routeCheckpoints.set(length - 1, {
        cursor: this._plannedRouteStepCursor,
        shown: this._shownBeat,
        taken:
          this._routeDecisionsFrom !== null
            ? Math.max(this._routeDecisionsFrom, 0) +
              this._vm.decisionCursors().taken
            : undefined,
      });
    }
  }

  forgetCheckpointsFrom(count: number): void {
    for (const index of this._routeCheckpoints.keys()) {
      if (index >= count) {
        this._routeCheckpoints.delete(index);
      }
    }
  }

  protected simulateRoute(
    route: RoutePlan,
    fromStep = 0,
    fromCheckpointOverride?: number,
  ): void {
    const startStep = route.steps[fromStep];
    const fromCheckpoint =
      fromCheckpointOverride ?? startStep?.checkpoint ?? -1;
    this.beginRoute(route, fromStep, fromCheckpoint);
    const counted = this._vm.counts();
    const system = this._host.system;
    const previewing = system.previewing;
    system.previewing = undefined;
    let unrepeatable: boolean | undefined;
    try {
      this._replaying = true;
      system.simulating = route.from;
      this._host.replayStarted();
      this.replayRoute(route, fromCheckpoint);
      unrepeatable = this.countedSince(counted);
      this.noteRouteTarget();
    } finally {
      if (this.simulating) {
        this._simulation = "fail";
        this._simulationFailure = "diverged";
      }
      this._targetWatch.abandon();
      this._routeUnrepeatable = unrepeatable ?? this.countedSince(counted);
      this._replaying = false;
      system.simulating = undefined;
      system.previewing = previewing;
      this._host.replayEnded();
    }
  }

  protected beginRoute(
    route: RoutePlan,
    fromStep: number,
    fromCheckpoint: number,
  ): void {
    this._simulationFailure = undefined;
    this._searchErrors = undefined;
    const fromDecision =
      this._routeCheckpoints.get(fromCheckpoint)?.taken ??
      route.steps[fromStep]?.decision ??
      0;
    this.putCheckpointsAside(route, fromCheckpoint + 1);
    this.forgetCheckpointsFrom(fromCheckpoint + 1);
    this._routeTargetShows = undefined;
    this._routeTargetEnding = null;
    this._routeTargetTunnelEnds = false;
    this._runner.forgetTunnelEnd();
    this._routeErrors = this._routeErrors.filter(
      (e) => e.at <= fromCheckpoint,
    );
    this._plannedRoute = route;
    this._plannedRouteChangeId = this._view.program.changes?.id;
    this._plannedRouteRoot = this._view.root;
    this._plannedRouteStart = this._host.startPlanKey(route.from);
    this._plannedRouteDisplayMode = this._host.beats.startingDisplayMode;
    this.simulateFlow = route.from;
    this._startAddress = route.to;
    this._routeDecisionsFrom = fromDecision;
    this._plannedRouteStepMap = null;
    this._plannedRouteStepCursor = fromStep;
    this._targetWatch.forget();
    this._routeUnrepeatable = undefined;
  }

  protected replayRoute(route: RoutePlan, startCheckpoint: number): void {
    const checkpoints = this._host.checkpoints;
    const resumed =
      startCheckpoint >= 0 && this._host.restoreCheckpoint(startCheckpoint);
    this._shownBeat = resumed
      ? this._routeCheckpoints.get(startCheckpoint)?.shown
      : undefined;
    if (!resumed && startCheckpoint >= 0) {
      checkpoints.truncate(0);
      this._routeCheckpoints.clear();
      this._plannedRouteStepCursor = 0;
      this._routeErrors = [];
      this._routeDecisionsFrom = 0;
    }
    if (!resumed) {
      this._host.resetModules();
      this.consoleOpen = undefined;
      this._runner.runtimeState = new RuntimeState();
      this._runner.jumpToFlow(route.from);
    }
    this._simulation = "simulating";
    this._linesBeforeTarget = 0;
    this._runner.beginReplay();
    this._routeCursorAddress = null;
    if (this._plannedRouteStepCursor >= route.steps.length - 1) {
      this._targetWatch.start();
    }
    this._routeDecisionsFrom ??= 0;
    this._vm.setDecisions(
      routeVerdicts(route.decisions, this._routeDecisionsFrom),
    );
    try {
      this._host.play();
    } finally {
      this._vm.setDecisions([]);
      this._routeDecisionsFrom = null;
      this._runner.forgetExecuted();
    }
  }

  passed(address: ProgramAddress): void {
    const route = this._plannedRoute;
    if (!route || address === this._routeCursorAddress) {
      return;
    }
    this._routeCursorAddress = address;
    const step = route.steps[this._plannedRouteStepCursor];
    if (step?.address !== address) {
      return;
    }
    const latestCheckpoint = this._host.checkpoints.length - 1;
    if (latestCheckpoint >= 0) {
      step.checkpoint = latestCheckpoint;
    }
    this._plannedRouteStepCursor++;
    if (this._plannedRouteStepCursor === route.steps.length - 1) {
      this._targetWatch.start();
    }
  }

  arriveAtTarget(
    status: Standing["status"],
    stepping: boolean,
  ): TargetArrival | null {
    const { beats } = this._host;
    if (!this.simulating || !this.reachedTarget) {
      this._linesBeforeTarget = this.simulating ? beats.linesGathered() : 0;
      return null;
    }
    if (status === "paused") {
      return null;
    }
    if (this._linesBeforeTarget === 0) {
      beats.showSimulatedScreenLine();
      this.reachTarget();
      return "reached";
    }
    this._targetWatch.end();
    if (storyRuns(status) && !stepping && beats.readsAhead()) {
      return null;
    }
    this._linesBeforeTarget -= 1;
    beats.playNext();
    return "showed";
  }

  protected reachTarget(): void {
    this._targetWatch.end();
    this._host.checkpoint();
    this._simulation = "success";
  }

  stoppedByEngine(): void {
    if (this.simulating && this.reachedTarget) {
      this._runner.endInError();
      this.reachTarget();
    }
  }

  protected keepsRouteCheckpoints(route: RoutePlan): boolean {
    const planned = this._plannedRoute;
    return (
      planned != null &&
      this._plannedRouteRoot === this._view.root &&
      sameChunksSince(
        this._view.program.changes,
        this._plannedRouteChangeId,
      ) &&
      sameChoiceKeys(planned, route) &&
      this.plannedRouteStartsAs(route.from)
    );
  }

  protected putCheckpointsAside(route: RoutePlan, count: number): void {
    const checkpoints = this._host.checkpoints;
    const planned = this._plannedRoute;
    if (!planned || !this.keepsRouteCheckpoints(route)) {
      checkpoints.dropKept();
      checkpoints.truncate(count);
      return;
    }
    const kept = checkpoints.kept;
    if (kept && checkpoints.length > Math.max(count, kept.from)) {
      const deepest = planned.steps.findLastIndex(
        (step) => step.checkpoint != null,
      );
      const step = planned.steps[deepest];
      if (
        step &&
        !followsKeptRoute(
          kept.route,
          planned,
          deepest,
          Math.max(
            step.decision + 1,
            this._routeCheckpoints.get(step.checkpoint!)?.taken ?? 0,
          ),
        )
      ) {
        checkpoints.dropKept();
      }
    }
    const errors = new Map<number, RouteError[]>();
    for (const e of this._routeErrors) {
      if (e.at >= count) {
        const at = errors.get(e.at);
        if (at) {
          at.push(e);
        } else {
          errors.set(e.at, [e]);
        }
      }
    }
    checkpoints.keep(
      count,
      () => ({
        steps: planned.steps.map((step) => ({ ...step })),
        decisions: planned.decisions,
      }),
      (index) => ({
        meta: this._routeCheckpoints.get(index),
        errors: errors.get(index) ?? [],
      }),
    );
  }

  protected replayKeptRoute(
    newRoute: RoutePlan,
    deeperThan: number,
  ): StoredCheckpoint | null | undefined {
    const checkpoints = this._host.checkpoints;
    const kept = checkpoints.kept;
    if (!kept || !this.keepsRouteCheckpoints(newRoute)) {
      return undefined;
    }
    const at = findKeptStep(kept, newRoute, deeperThan, {
      takenAt: (checkpoint) =>
        checkpoints.keptMarkOf(checkpoint)?.meta?.taken ?? 0,
      canResume: (checkpoint) => {
        const snapshot = checkpoints.keptSnapshotOf(checkpoint);
        return snapshot !== undefined && this._vm.canSaveAt(snapshot);
      },
    });
    const { steps } = kept.route;
    const checkpoint = at === undefined ? undefined : steps[at]?.checkpoint;
    if (
      at === undefined ||
      checkpoint == null ||
      !this.restoreKeptCheckpoints(kept.from, checkpoint)
    ) {
      return undefined;
    }
    this.simulateRoute(
      {
        ...newRoute,
        steps: [
          ...steps.slice(0, at + 1).map((step) => ({ ...step })),
          ...newRoute.steps.slice(at + 1),
        ],
      },
      at,
    );
    return this.newestCheckpoint();
  }

  protected restoreKeptCheckpoints(from: number, through: number): boolean {
    const marks = this._host.checkpoints.restoreKept(through);
    if (!marks) {
      return false;
    }
    this.forgetCheckpointsFrom(from);
    const errors = this._routeErrors.filter((e) => e.at < from);
    for (const [index, mark] of marks.entries()) {
      if (mark.meta) {
        this._routeCheckpoints.set(from + index, mark.meta);
      }
      errors.push(...mark.errors);
    }
    this._routeErrors = errors;
    return true;
  }

  protected noteRouteTarget(): void {
    if (this._simulation !== "success") {
      return;
    }
    const ended = this._runner.tunnelEndedAt;
    this._routeTargetTunnelEnds =
      ended !== null &&
      this._startAddress != null &&
      chunkOfAddress(ended) === chunkOfAddress(this._startAddress);
    this._routeTargetEnding = null;
    const { checkpoints, interpreter } = this._host;
    if (interpreter.hasQueuedBeats) {
      this._routeTargetShows = true;
      return;
    }
    const last = checkpoints.length - 1;
    const ahead = this.aheadOfTarget();
    const shows = ahead.kind === "beat";
    this._routeTargetEnding = endingAhead(
      ahead,
      ("at" in ahead ? this._view.documentLocationOf(ahead.at) : null) ??
        this._runner.lastExecutedDocumentLocation(),
      this._routeErrors.findLast((e) => e.error.type === ErrorType.Error)
        ?.error,
    );
    this._host.restoreCheckpoint(last);
    if (shows || !this._shownBeat) {
      this._routeTargetShows = shows;
      return;
    }
    interpreter.requeue({ ...this._shownBeat, hold: true });
    const meta = this._routeCheckpoints.get(last);
    checkpoints.truncate(last);
    this._host.checkpoint();
    if (meta) {
      this._routeCheckpoints.set(last, { ...meta, shown: this._shownBeat });
    }
    this._routeTargetShows = true;
  }

  protected aheadOfTarget(): RunAhead {
    const ending = this._runner.endedAs;
    if (ending === "error") {
      return { kind: "error", message: null, at: null };
    }
    return ending
      ? { kind: ending, at: this._runner.storyEndedAt }
      : runAhead(this._vm, {
          tunnelAtBase: this._runner.tunnelAtBase,
          callDepthLimit: this._runner.callDepthLimit,
        });
  }

  jumpShowsBeat(address: ProgramAddress): boolean {
    this._runner.jumpTo(address, true);
    return showsBeatAhead(this._vm, {
      tunnelAtBase: this._runner.tunnelAtBase,
    });
  }

  protected plannedRouteStartsAs(from: string): boolean {
    return (
      this._plannedRoute?.from === from &&
      this._host.startPlanKey(from) === this._plannedRouteStart &&
      this._host.beats.startingDisplayMode ===
        this._plannedRouteDisplayMode
    );
  }

  routeResumption(from: string, to: ProgramAddress): RouteResumption {
    const route = this._plannedRoute;
    const changes = this._view.program.changes;
    if (
      !route ||
      !this.plannedRouteStartsAs(from) ||
      !sameChoiceKeys(route, {
        pins: this.pinnedOptions.key,
        played: this.playedOptions.key,
      }) ||
      !changes
    ) {
      return { replayOnly: false };
    }
    return resumptionOf(
      {
        vm: this._vm,
        route,
        checkpoints: this._host.checkpoints,
        cursorOf: (index) => this._routeCheckpoints.get(index)?.cursor,
        leaveStanding: () => this._runner.discardOpenStoryLine(),
      },
      to,
      this.pinnedOptions,
      this.playedOptions,
      { root: this._plannedRouteRoot, changeId: this._plannedRouteChangeId },
      { root: this._view.root, changes },
    );
  }

  get levelZeroStore(): LevelZeroStore {
    return this._levelZeroWorks;
  }

  searchesFromLevelZeroWork(from: string, to: ProgramAddress): boolean {
    return this._levelZeroWorks.reaches(from, to, this.pinnedOptions.key);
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

  protected replayFromTop(route: RoutePlan): StoredCheckpoint | null {
    this._runner.runtimeState = new RuntimeState();
    this.simulateRoute(route);
    return this.newestCheckpoint();
  }

  replayPatchedRoute(
    newRoute: RoutePlan,
    limits?: { steps: number; checkpoint: number },
  ): StoredCheckpoint | null {
    if (!this._plannedRoute || !this.plannedRouteStartsAs(newRoute.from)) {
      return this.replayFromTop(newRoute);
    }
    let valid =
      limits == null
        ? newRoute.steps.length
        : Math.max(0, Math.min(limits.steps, newRoute.steps.length));
    let checkpoint: number | null = null;
    while (valid > 0) {
      const step = newRoute.steps[valid - 1]!;
      checkpoint = this.stepCheckpoint(step.seq || "", {
        address: step.address,
        index: valid - 1,
        maxCheckpoint: limits?.checkpoint,
      });
      if (checkpoint !== null) {
        break;
      }
      valid -= 1;
    }
    if (limits?.steps !== 0) {
      const resumed = this.replayKeptRoute(newRoute, valid - 1);
      if (resumed !== undefined) {
        return resumed;
      }
    }
    if (checkpoint === null) {
      return this.replayFromTop(newRoute);
    }
    const steps = this._plannedRoute.steps.slice(0, valid);
    for (let i = valid; i < newRoute.steps.length; i += 1) {
      steps.push(newRoute.steps[i]!);
    }
    this.simulateRoute({ ...newRoute, steps }, valid - 1);
    return this.newestCheckpoint();
  }
}
