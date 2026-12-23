import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import {
  plainText,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import type { StartSetting } from "@impower/sparkdown/src/program/startingValueLiterals";
import {
  CALL_DEPTH_LIMIT,
  callDepthExceededMessage,
} from "@impower/sparkdown/src/route";
import type {
  CallRecord,
  Choice,
  DeclarationDiagnostic,
  Diagnostic,
  Ending as StoryEnding,
  RunResult,
  Standing,
  Stop,
  Value,
  Vm,
} from "@impower/sparkdown/src/vm";
import type { InterpreterModule } from "../../modules/interpreter/classes/InterpreterModule";
import { RuntimeState } from "../classes/RuntimeState";
import type { BreakpointRegistry } from "../debug/BreakpointRegistry";
import type { DebugInspector } from "../debug/DebugInspector";
import { ErrorType } from "../enums/ErrorType";
import type { ProgramView } from "../program/ProgramView";
import type { DocumentLocation } from "../types/DocumentLocation";
import type { ScriptLocation } from "../types/ScriptLocation";
import { drawsSettled } from "../utils/drawsSettled";
import { storyPositions, type StoryPositions } from "../utils/storyPositions";
import { storyRuns } from "../utils/storyRuns";
import type { BeatPresenter } from "./BeatPresenter";
import type { RunHistoryController } from "./RunHistoryController";
import type { SceneObserver } from "./SceneObserver";
import { WarningsInOrder } from "./WarningsInOrder";

export type Traversal = "in" | "out" | "over" | "continue";

export type TargetArrival = "reached" | "showed";

type ShownChoice = Pick<Choice, "parts" | "address">;

export type StoryVm = Pick<
  Vm,
  | "applySaveValues"
  | "choose"
  | "end"
  | "reset"
  | "run"
  | "stack"
  | "standing"
  | "start"
>;

export interface RunnerHost {
  readonly simulating: boolean;
  readonly replaying: boolean;
  readonly holdingFlush: boolean;
  readonly recordsExecuted: boolean;
  readonly awaitsRouteStep: boolean;
  readonly stopsAfter: ProgramAddress | null;
  readonly reachedTarget: boolean;
  readonly interpreter: Pick<
    InterpreterModule,
    | "flush"
    | "nextBeat"
    | "queue"
    | "queuedBeats"
    | "shouldFlush"
    | "state"
  >;
  readonly inspector: Pick<
    DebugInspector,
    "announcedStop" | "beginStep" | "clearVariableReferences" | "stoppedDepth"
  >;
  readonly history: Pick<RunHistoryController, "run" | "supersedeRolls">;
  startPlan(flow: string): StartSetting;
  forkRun(): void;
  cancelPreview(): void;
  endTurn(): void;
  releaseAbandonedGates(): void;
  storyReset(): void;
  passed(address: ProgramAddress): void;
  arriveAtTarget(
    status: Standing["status"],
    stepping: boolean,
  ): TargetArrival | null;
  stoppedByEngine(): void;
  choiceTaken(menu: readonly ShownChoice[], index: number): void;
  report(
    message: string,
    type: ErrorType,
    location?: ScriptLocation | null,
    endsStory?: boolean,
  ): void;
  notifyExecuted(): void;
  notifyHitBreakpoint(): void;
  notifyStepped(): void;
}

interface StepOrigin {
  readonly traversal: Exclude<Traversal, "continue">;
  readonly depth: number;
  readonly location: ScriptLocation | null;
  returnedAt?: ProgramAddress;
}

interface BeatStart {
  readonly interpreter: InterpreterModule["state"];
  readonly queued: number;
}

const EXECUTION_STEP_LIMIT = 2_000_000;

const sameLocation = (
  a: ScriptLocation | null | undefined,
  b: ScriptLocation | null | undefined,
): boolean => {
  if (!a || !b) {
    return !a && !b;
  }
  return a.length === b.length && a.every((value, i) => value === b[i]);
};

export const shownBy = (
  stop: Stop,
): {
  display: readonly Value[];
  choices: readonly Choice[];
  parts: readonly StoryPart[];
} | null => {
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
  if (
    !beat?.parts.length &&
    !beat?.display.length &&
    choices.length === 0
  ) {
    return null;
  }
  return {
    display: beat?.display ?? [],
    choices: stop.kind === "chose" ? [] : choices,
    parts: beat?.parts ?? [],
  };
};

export class StoryRunner {
  protected readonly _vm: StoryVm;

  protected readonly _view: ProgramView;

  protected readonly _breakpoints: Pick<
    BreakpointRegistry,
    "addresses" | "entryCode" | "watches"
  >;

  protected readonly _scenes: Pick<SceneObserver, "arrivals" | "observe">;

  protected readonly _beats: Pick<
    BeatPresenter,
    | "carryOn"
    | "ending"
    | "endOnError"
    | "noteClears"
    | "passStoppedBeat"
    | "placeSimulatedScreenLine"
    | "presentsAtStop"
    | "readsAhead"
    | "showQueued"
    | "simulationCarriesScreenLine"
  >;

  protected readonly _host: RunnerHost;

  protected readonly _warnings = new WarningsInOrder();

  protected _positions: StoryPositions;
  get positions(): StoryPositions {
    return this._positions;
  }

  protected _seed: number | undefined;

  protected _storyEnded: StoryEnding | null = null;

  protected _storyEndedAt: ProgramAddress | null = null;
  get storyEndedAt(): ProgramAddress | null {
    return this._storyEndedAt;
  }

  protected _tunnelEndsAtBase = false;
  get tunnelAtBase(): "end" | "error" {
    return this._tunnelEndsAtBase ? "end" : "error";
  }

  protected _tunnelEndedAt: ProgramAddress | null = null;
  get tunnelEndedAt(): ProgramAddress | null {
    return this._tunnelEndedAt;
  }

  protected _executingAddress: ProgramAddress | null = null;
  get executingAddress(): ProgramAddress | null {
    return this._executingAddress;
  }

  protected _executingLocation: ScriptLocation | null = null;
  get executingLocation(): ScriptLocation | null {
    return this._executingLocation;
  }

  protected _awaiting: ScriptLocation | null = null;
  get awaiting(): ScriptLocation | null {
    return this._awaiting;
  }

  protected _executionStepLimit: number;

  protected _executionStepsRemaining: number;

  protected _callDepthLimit = CALL_DEPTH_LIMIT;
  get callDepthLimit(): number {
    return this._callDepthLimit;
  }

  protected _executionBudgetExhausted = false;

  protected _stepping = false;
  get stepping(): boolean {
    return this._stepping;
  }

  protected _steppingInThroughEntry = false;

  protected _executedSince: readonly ProgramAddress[] = [];

  protected _runtimeState = new RuntimeState();
  get runtimeState(): RuntimeState {
    return this._runtimeState;
  }
  set runtimeState(runtime: RuntimeState) {
    this._runtimeState = runtime;
  }

  protected _beatStart: BeatStart | null = null;
  get beatStartInterpreter(): BeatStart["interpreter"] | null {
    if (!this._beatStart) {
      return null;
    }
    const { interpreter, queued } = this._beatStart;
    const shown = queued - this._host.interpreter.queuedBeats.length;
    const passed =
      this._vm.standing().status === "choosing"
        ? Math.min(shown, queued - 1)
        : shown;
    return passed > 0
      ? { ...interpreter, buffer: interpreter.buffer?.slice(passed) }
      : interpreter;
  }

  constructor(
    parts: {
      vm: StoryVm;
      view: ProgramView;
      breakpoints: StoryRunner["_breakpoints"];
      scenes: StoryRunner["_scenes"];
      beats: StoryRunner["_beats"];
    },
    host: RunnerHost,
    options?: { stepLimit?: number },
  ) {
    this._vm = parts.vm;
    this._view = parts.view;
    this._breakpoints = parts.breakpoints;
    this._scenes = parts.scenes;
    this._beats = parts.beats;
    this._host = host;
    this._positions = storyPositions(parts.vm, parts.view.root);
    this._executionStepLimit = options?.stepLimit ?? EXECUTION_STEP_LIMIT;
    this._executionStepsRemaining = this._executionStepLimit;
  }

  useProgram(root: ProgramRoot): void {
    this._storyEnded = null;
    this._storyEndedAt = null;
    this._positions = storyPositions(this._vm, root);
  }

  forgetSeed(): void {
    this._seed = undefined;
  }

  get endedAs(): StoryEnding | null {
    return this._vm.standing().status === "stopped" ? this._storyEnded : null;
  }

  restoreEnding(ended: StoryEnding | null): void {
    this._storyEnded = ended;
    this._storyEndedAt = null;
  }

  endInError(): void {
    this._vm.end();
    this._storyEnded = "error";
    this._storyEndedAt = null;
  }

  tunnelsFrom(flow: string | null | undefined): void {
    this._tunnelEndsAtBase =
      flow != null && this._view.root.startsAwayFromStart(flow);
  }

  forgetTunnelEnd(): void {
    this._tunnelEndedAt = null;
  }

  executeFrom(location: ScriptLocation | null): void {
    this._executingAddress = null;
    this._executingLocation = location;
  }

  beginReplay(): void {
    this.executeFrom(null);
    this.forgetExecuted();
  }

  forgetExecuted(): void {
    this._executedSince = [];
  }

  standOnLastExecuted(): ScriptLocation | null {
    this._executingLocation =
      this.lastExecutedScriptLocation() ?? this._executingLocation;
    this._awaiting = this._executingLocation;
    return this._executingLocation;
  }

  awaitLastExecuted(): void {
    this._awaiting = this.lastExecutedScriptLocation();
  }

  awaitInteraction(): ScriptLocation | null {
    this._awaiting =
      this.lastExecutedScriptLocation() ?? this._executingLocation;
    return this._awaiting;
  }

  discardOpenStoryLine(): void {
    this._awaiting = null;
  }

  rewindStory(): void {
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
    this.reportDeclared(diagnostics);
    this._host.storyReset();
    this._storyEnded = null;
    this._storyEndedAt = null;
  }

  jumpTo(address: ProgramAddress, withStartingValues = false): void {
    this.discardOpenStoryLine();
    const plan = withStartingValues
      ? this._host.startPlan(this._view.jumpStartOf(address))
      : undefined;
    this.resetStory(plan?.seed);
    this._tunnelEndsAtBase = this._view.jumpEndsTunnelAtBase(address);
    if (this._positions.jumpTo(address, plan && (plan.args ?? []), plan)) {
      throw new Error(`Address not found: ${address}`);
    }
  }

  jumpToFlow(flow: string): void {
    this.discardOpenStoryLine();
    const plan = this._host.startPlan(flow);
    this.resetStory(plan.seed);
    this._tunnelEndsAtBase = this._view.root.startsAwayFromStart(flow);
    if (this._positions.startFlow(flow, plan.args, plan)) {
      throw new Error(`Flow not found: ${flow}`);
    }
  }

  rerunToMenu(): readonly Choice[] {
    this.noteBeatStart();
    while (this._host.interpreter.queuedBeats.length > 0) {
      this._host.interpreter.flush();
    }
    for (;;) {
      const run = this._vm.run({ tunnelAtBase: this.tunnelAtBase });
      this.reportDiagnostics(run.diagnostics);
      if (run.stop.kind === "choices") {
        return run.stop.choices;
      }
      if (run.stop.kind !== "beat") {
        return [];
      }
    }
  }

  menuShowing(): readonly Choice[] {
    if (this._vm.standing().status !== "choosing") {
      return [];
    }
    const { stop } = this._vm.run();
    return stop.kind === "choices" ? stop.choices : [];
  }

  choose(menu: readonly Choice[], index: number): void {
    this._vm.choose(index);
    this.noteChoiceTaken(menu, index);
  }

  noteChoiceTaken(menu: readonly ShownChoice[], index: number): void {
    this._runtimeState.recordChoice(
      menu.map((choice) => plainText(choice.parts)),
      index,
    );
    this._host.choiceTaken(menu, index);
  }

  continue(preserveExecuted?: boolean): boolean {
    const host = this._host;
    if (this._beats.ending) {
      return true;
    }
    host.history.supersedeRolls();
    if (host.history.run.behindLatest) {
      host.forkRun();
    }
    if (
      !preserveExecuted &&
      !(host.interpreter.shouldFlush() && !this._beats.readsAhead())
    ) {
      this._runtimeState = new RuntimeState();
    }
    this._awaiting = null;
    this.resetExecutionBudget();
    host.inspector.clearVariableReferences();
    host.endTurn();
    let done = false;
    const outer = !this._stepping;
    this._stepping = true;
    try {
      do {
        done = this.runToStop();
      } while (!done);
    } finally {
      if (outer) {
        this._stepping = false;
      }
    }
    if (outer) {
      this._beats.endOnError();
    }
    if (!host.simulating && !host.holdingFlush && !host.replaying) {
      host.notifyExecuted();
    }
    if (outer) {
      this._beats.carryOn();
    }
    return done;
  }

  step(traversal: Traversal = "continue"): boolean {
    const host = this._host;
    if (this._beats.ending) {
      return true;
    }
    if (host.history.run.behindLatest) {
      return false;
    }
    host.history.supersedeRolls();
    host.cancelPreview();
    this._awaiting = null;
    this.resetExecutionBudget();
    const origin = {
      depth: host.inspector.stoppedDepth(),
      location: this._executingLocation,
    };
    host.inspector.beginStep();
    this._steppingInThroughEntry = false;
    const outer = !this._stepping;
    this._stepping = true;
    let done = false;
    try {
      if (traversal === "continue") {
        done = this.runToStop();
      } else {
        do {
          done = this.stepToStop(traversal, origin);
        } while (!done);
      }
    } finally {
      if (outer) {
        this._stepping = false;
      }
    }
    if (outer) {
      this._beats.endOnError();
    }
    if (traversal !== "continue" && !host.inspector.announcedStop) {
      host.notifyStepped();
    }
    host.releaseAbandonedGates();
    return done;
  }

  protected resetExecutionBudget(): void {
    this._executionBudgetExhausted = false;
    this._executionStepsRemaining = this._executionStepLimit;
  }

  runToStop(): boolean {
    for (;;) {
      const done = this.advance(null);
      if (done !== undefined) {
        return done;
      }
    }
  }

  protected stepToStop(
    traversal: StepOrigin["traversal"],
    origin: { depth: number; location: ScriptLocation | null },
  ): boolean {
    const step: StepOrigin = { traversal, ...origin };
    for (;;) {
      const done = this.advance(step);
      if (done !== undefined) {
        return done;
      }
    }
  }

  protected advance(step: StepOrigin | null): boolean | undefined {
    if (!this.spendStep()) {
      return true;
    }
    this.notePassed();
    const status = this._vm.standing().status;
    const arrival = this._host.arriveAtTarget(status, step !== null);
    if (arrival) {
      return arrival === "reached" ? true : undefined;
    }
    if (this.showsQueued(step) || !storyRuns(status)) {
      return this.showQueued(step, status);
    }
    if (status === "ready") {
      this.noteBeatStart();
    }
    return step ? this.stepInstruction(step) : this.runBatch();
  }

  protected noteBeatStart(): void {
    const { state, queuedBeats } = this._host.interpreter;
    this._beatStart = {
      interpreter: structuredClone(state),
      queued: queuedBeats.length,
    };
  }

  protected spendStep(): boolean {
    if (this._executionStepsRemaining <= 0) {
      this._executionBudgetExhausted = true;
      this._host.report(
        `Execution exceeded ${this._executionStepLimit} ${
          this._executionStepLimit === 1 ? "step" : "steps"
        }: possible infinite loop`,
        ErrorType.Error,
      );
      return false;
    }
    this._executionStepsRemaining -= 1;
    return true;
  }

  protected notePassed(): void {
    const address = this._positions.previous();
    if (address != null && address !== this._executingAddress) {
      this._executingAddress = address;
      this._scenes.observe(address);
    }
    const executed = this._executedSince;
    this._executedSince = [];
    if (executed.length > 0) {
      for (const passed of executed) {
        this._host.passed(passed);
      }
    } else if (address != null) {
      this._host.passed(address);
    }
  }

  protected showsQueued(step: StepOrigin | null): boolean {
    return (
      this._host.interpreter.shouldFlush() &&
      !(!step && this._beats.readsAhead()) &&
      !this._beats.simulationCarriesScreenLine()
    );
  }

  protected showQueued(
    step: StepOrigin | null,
    status: Standing["status"],
  ): boolean | undefined {
    if (step && this._beats.presentsAtStop()) {
      const next = this._host.interpreter.nextBeat;
      if (
        storyRuns(status) &&
        next &&
        drawsSettled(next) &&
        this.insideSteppedFrame(step)
      ) {
        this._beats.passStoppedBeat();
        return undefined;
      }
      this._host.notifyStepped();
      return true;
    }
    return this._beats.showQueued() || undefined;
  }

  protected runBatch(): boolean | undefined {
    const { simulating } = this._host;
    const budget = this._executionStepsRemaining + 1;
    const breakpoints = this.batchStops();
    const run = this.inOrder(() =>
      this._vm.run({
        steps: budget,
        callbackSteps: budget - 1,
        callDepth: this._callDepthLimit,
        tunnelAtBase: this.tunnelAtBase,
        recordBeatAddresses: true,
        recordExecuted: true,
        breakpoints,
        watches: this._breakpoints.watches.length > 0 ? "check" : "ignore",
      }),
    );
    this._executionStepsRemaining -= Math.max(0, run.steps - 1);
    const overran = run.steps > budget;
    const last = this.passEarlierSteps(run);
    this.noteRun(run, overran, run.instructionStarts.diagnostics.at(-1));
    if (overran) {
      return undefined;
    }
    if (run.stop.kind === "chose") {
      this.noteChoiceTaken(run.stop.choices, run.stop.index);
    }
    const hit = this.hitsBreakpoint(run, last);
    if (
      !hit &&
      (run.stop.kind === "depthLimit" ||
        (run.stop.kind === "breakpoint" &&
          run.standing.callDepth > this._callDepthLimit))
    ) {
      return this.stopAtDepthLimit();
    }
    this.queueShown(run.stop, this.standAt(run.standing.previous));
    if (hit && !simulating) {
      this._host.notifyHitBreakpoint();
      return true;
    }
    return run.stop.kind === "breakpoint" ? undefined : false;
  }

  protected batchStops(): ProgramAddress[] {
    const { simulating, stopsAfter } = this._host;
    return [
      ...(simulating ? [] : this._breakpoints.addresses),
      ...this._scenes.arrivals(),
      ...(stopsAfter === null ? [] : [stopsAfter]),
    ];
  }

  protected hitsBreakpoint(
    run: RunResult,
    last: readonly ProgramAddress[],
  ): boolean {
    const asked = this._breakpoints.addresses;
    return (
      run.breaks.some(
        (hit) => hit.kind === "write" || asked.includes(hit.address),
      ) ||
      (this._host.simulating && last.some((address) => asked.includes(address)))
    );
  }

  protected passEarlierSteps({
    executed,
    instructionStarts,
  }: RunResult): readonly ProgramAddress[] {
    const host = this._host;
    const starts = instructionStarts.executed;
    const start = starts.at(-1) ?? 0;
    const last = executed.slice(start);
    const before = executed[start - 1];
    if (before !== undefined) {
      this._executingAddress = before;
      this.standAt(before);
    }
    if (host.awaitsRouteStep) {
      const passed = host.recordsExecuted
        ? executed.slice(0, start)
        : starts.slice(1).flatMap((next) => executed[next - 1] ?? []);
      for (const address of passed) {
        host.passed(address);
      }
    }
    this._executedSince = host.recordsExecuted ? last : [];
    return last;
  }

  protected standAt(
    address: ProgramAddress | null,
  ): ScriptLocation | undefined {
    const location = this._view.scriptLocationOf(address);
    if (location) {
      this._executingLocation = location;
    }
    return location;
  }

  protected stopAtDepthLimit(): true {
    this._vm.end();
    this._host.report(
      callDepthExceededMessage(this._callDepthLimit),
      ErrorType.Error,
    );
    this._host.stoppedByEngine();
    return true;
  }

  protected stepInstruction(step: StepOrigin): boolean | undefined {
    const budget = this._executionStepsRemaining;
    const run = this.inOrder(() =>
      this._vm.run({
        steps: 1,
        callbackSteps: budget,
        callDepth: this._callDepthLimit,
        tunnelAtBase: this.tunnelAtBase,
        recordBeatAddresses: true,
        recordExecuted: this._host.recordsExecuted,
        breakpoints: this._breakpoints.addresses,
        watches: this._breakpoints.watches.length > 0 ? "check" : "ignore",
      }),
    );
    this._executionStepsRemaining -= Math.max(0, run.steps - 1);
    const overran = run.steps - 1 > budget;
    this.noteRun(run, overran);
    this._executedSince = run.executed;
    if (run.stop.kind === "chose") {
      this.noteChoiceTaken(run.stop.choices, run.stop.index);
    }
    if (overran) {
      return undefined;
    }
    if (run.stop.kind === "depthLimit") {
      return this.stopAtDepthLimit();
    }
    const executedBefore = this._executingLocation;
    this.queueShown(run.stop, this.standAt(run.standing.previous));
    if (this._host.simulating) {
      return false;
    }
    if (run.breaks.length > 0) {
      this._host.notifyHitBreakpoint();
      return true;
    }
    return this.finishStep(step, executedBefore);
  }

  protected queueShown(
    stop: Stop,
    location: ScriptLocation | undefined,
  ): void {
    const shown = shownBy(stop);
    if (!shown) {
      return;
    }
    const interpreter = this._host.interpreter;
    const waiting = interpreter.queuedBeats.length;
    const screenLine = this._beats.simulationCarriesScreenLine()
      ? interpreter.flush()
      : undefined;
    interpreter.queue(
      shown.display,
      shown.choices.map((choice) => choice.parts),
      shown.parts,
      location,
      this._host.simulating && this._host.reachedTarget,
    );
    this._beats.noteClears();
    if (screenLine) {
      this._beats.placeSimulatedScreenLine(screenLine);
    }
    if (this._beatStart) {
      const added = interpreter.queuedBeats.length - waiting;
      this._beatStart = {
        ...this._beatStart,
        queued: this._beatStart.queued + added,
      };
    }
  }

  protected finishStep(
    step: StepOrigin,
    executedBefore: ScriptLocation | null,
  ): boolean | undefined {
    const address = this._positions.previous();
    if (step.traversal === "in") {
      if (address != null && this._breakpoints.entryCode().has(address)) {
        this._steppingInThroughEntry = true;
        return undefined;
      }
      if (this._steppingInThroughEntry) {
        this._steppingInThroughEntry = false;
        this._host.notifyStepped();
        return true;
      }
    }
    const returned =
      step.traversal !== "in" &&
      this._host.inspector.stoppedDepth() < step.depth;
    if (returned) {
      step.returnedAt ??= address;
    }
    const ranInCaller = returned && address !== step.returnedAt;
    if (
      !ranInCaller &&
      (sameLocation(executedBefore, this._executingLocation) ||
        sameLocation(step.location, this._executingLocation))
    ) {
      return undefined;
    }
    if (!this.insideSteppedFrame(step)) {
      this._host.notifyStepped();
      return true;
    }
    return false;
  }

  protected insideSteppedFrame({ traversal, depth }: StepOrigin): boolean {
    const stopped = this._host.inspector.stoppedDepth();
    if (traversal === "out") {
      return stopped >= depth;
    }
    if (traversal === "over") {
      return stopped > depth;
    }
    return false;
  }

  protected noteRun(
    run: RunResult,
    overran: boolean,
    earlierDiagnostics = 0,
  ): void {
    for (const condition of run.conditions) {
      this._runtimeState.recordCondition(condition.value);
    }
    const stop = run.stop;
    if (stop.kind === "ended" && stop.ending !== null) {
      this._storyEnded = stop.ending;
      this._storyEndedAt = stop.address;
      if (stop.tunnelReturn) {
        this._tunnelEndedAt = stop.address;
      }
    }
    const interrupted = stop.kind === "ended" && stop.ending === "error";
    if (overran && !interrupted) {
      this.endInError();
    }
    const reported = this._warnings.takeReported(run.diagnostics);
    this.reportDiagnostics(
      run.diagnostics.slice(0, earlierDiagnostics),
      reported,
    );
    this.reportDiagnostics(
      run.diagnostics.slice(
        earlierDiagnostics,
        overran && interrupted ? -1 : undefined,
      ),
      reported,
    );
    for (const address of run.beatAddresses) {
      this._runtimeState.recordExecution(address);
    }
  }

  noteCall(record: CallRecord): void {
    for (const condition of record.conditions) {
      this._runtimeState.recordCondition(condition.value);
    }
    this.reportDiagnostics(
      record.diagnostics,
      this._warnings.takeReported(record.diagnostics),
    );
  }

  protected _heldDeclared: readonly DeclarationDiagnostic[] = [];

  holdDeclared(diagnostics: readonly DeclarationDiagnostic[]): void {
    this._heldDeclared = diagnostics;
  }

  reportHeldDeclared(): void {
    this.reportDeclared(this._heldDeclared);
  }

  reportDeclared(diagnostics: readonly DeclarationDiagnostic[]): void {
    this._heldDeclared = [];
    for (const { severity, message, declaration } of diagnostics) {
      const location = this._view.scriptLocationOf(declaration) ?? null;
      if (
        severity === "error" &&
        !this._view.reportsErrorAt(this._view.documentLocation(location))
      ) {
        this._host.report(message, ErrorType.Error, location, false);
      }
    }
    this.reportDiagnostics(
      diagnostics.filter(({ severity }) => severity === "warning"),
    );
  }

  inOrder<R>(run: () => R): R {
    const { simulating, replaying } = this._host;
    return this._warnings.during(!simulating && !replaying, run);
  }

  reportWarnedBefore(
    warnings: readonly Diagnostic[],
    at: ProgramAddress | null,
  ): void {
    for (const { message, address } of this._warnings.reportNow(warnings)) {
      this._host.report(
        message,
        ErrorType.Warning,
        this._view.scriptLocationOf(address ?? at) ?? this._executingLocation,
      );
    }
  }

  reportDiagnostics(
    diagnostics: readonly Diagnostic[],
    reported?: ReadonlySet<Diagnostic>,
  ): void {
    for (const severity of ["error", "warning"] as const) {
      for (const diagnostic of diagnostics) {
        if (diagnostic.severity === severity && !reported?.has(diagnostic)) {
          this._host.report(
            diagnostic.message,
            severity === "warning" ? ErrorType.Warning : ErrorType.Error,
            this._view.scriptLocationOf(
              diagnostic.address ?? this._positions.previous(),
            ) ?? this._executingLocation,
          );
        }
      }
    }
  }

  lastExecutedAddress(): ProgramAddress | undefined {
    return this._runtimeState.pathsExecutedThisFrame
      .toArray()
      .findLast(
        (entry): entry is ProgramAddress =>
          typeof entry === "number" &&
          this._view.scriptLocationOf(entry) !== undefined,
      );
  }

  lastExecutedScriptLocation(): ScriptLocation | null {
    return (
      this._view.scriptLocationOf(this.lastExecutedAddress()) ?? null
    );
  }

  lastExecutedDocumentLocation(): DocumentLocation | null {
    return this._view.documentLocationOf(this.lastExecutedAddress());
  }
}
