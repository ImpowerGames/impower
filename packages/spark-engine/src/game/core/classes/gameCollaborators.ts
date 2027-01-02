import type { Host, Vm } from "@impower/sparkdown/src/vm";
import { BreakpointRegistry } from "../debug/BreakpointRegistry";
import { DebugInspector, type DebugHost } from "../debug/DebugInspector";
import { ErrorType } from "../enums/ErrorType";
import {
  BeatPresenter,
  type BeatHost,
  type BeatOptions,
} from "../execution/BeatPresenter";
import { PlayerAdvance, type AdvanceHost } from "../execution/PlayerAdvance";
import {
  RunHistoryController,
  type RollHost,
} from "../execution/RunHistoryController";
import { RunReporter } from "../execution/RunReporter";
import { SceneObserver, type SceneHost } from "../execution/SceneObserver";
import { StoryRunner, type RunnerHost } from "../execution/StoryRunner";
import {
  GamePreviewController,
  type PreviewHost,
} from "../preview/GamePreviewController";
import type { ProgramView } from "../program/ProgramView";
import type { KeptRoute } from "../route/keptRoute";
import type { RouteCheckpointMark } from "../route/routeCheckpointMark";
import { RoutePlanner, type PlannerHost } from "../route/RoutePlanner";
import { GameSaveStore, type SaveHost } from "../saves/GameSaveStore";
import { SaveValueEditor } from "../saves/SaveValueEditor";
import type { GameConfiguration } from "../types/GameConfiguration";
import type { HeldStop } from "../types/HeldStop";
import type { Instructions } from "../types/Instructions";
import type { ScriptLocation } from "../types/ScriptLocation";
import type { CheckpointHost } from "./CheckpointStore";
import { Coordinator } from "./Coordinator";
import type { Game } from "./Game";
import type { Module } from "./Module";
import { keptThroughMenu } from "./presenters/textLayouts";
import { RuntimeState } from "./RuntimeState";

export interface GameInternals {
  readonly game: Game<any>;
  readonly storyHost: Host;
  readonly whenDestroyed: Promise<void>;
  coordinator: Coordinator<any> | null;
  shownBeat: Instructions | undefined;
  eachModule(run: (module: Module) => void): void;
  modules(): [name: string, module: Module][];
  dropCoordinator(): void;
  enterPreviewing(): void;
  report(
    message: string,
    type: ErrorType,
    location?: ScriptLocation | null,
    endsStory?: boolean,
  ): void;
}

export interface GameCollaborators {
  view: ProgramView;
  breakpoints: BreakpointRegistry;
  saveValues: SaveValueEditor;
  inspector: DebugInspector;
  scenes: SceneObserver;
  beats: BeatPresenter;
  runner: StoryRunner;
  planner: RoutePlanner;
  history: RunHistoryController<RouteCheckpointMark, KeptRoute>;
  saves: GameSaveStore;
  reporter: RunReporter;
  advance: PlayerAdvance;
  preview: GamePreviewController;
}

const presentBeat = (
  internals: GameInternals,
  instructions: Instructions,
  options?: BeatOptions,
): Coordinator<any> =>
  (internals.coordinator = new Coordinator(
    internals.game,
    instructions,
    options,
  ));

const forkRun = ({ history, planner }: GameCollaborators): void => {
  if (history.forkRun()) {
    planner.forgetCheckpointsFrom(history.checkpoints.length);
  }
};

const holdStop = (
  { game }: GameInternals,
  { inspector, history, runner }: GameCollaborators,
  reason: HeldStop["reason"],
): void =>
  inspector.holdStop({
    reason,
    beat: history.run.current,
    runMoves: history.run.moves,
    address: runner.positions.previous(),
    location: runner.executingLocation,
    queued: game.module.interpreter.hasQueuedBeats,
  });

const playsStory = ({ game }: GameInternals): boolean =>
  game.state === "running" && !game.context.system.previewing;

const sceneHost = (
  internals: GameInternals,
  parts: GameCollaborators,
  recordsSceneArrivals: boolean,
): SceneHost => ({
  get observes() {
    return !internals.game.destroyed && !parts.planner.simulating;
  },
  get recordsArrivals() {
    return (
      recordsSceneArrivals &&
      !internals.game.destroyed &&
      (parts.planner.simulating ? parts.planner.onLastStep : playsStory(internals))
    );
  },
  get positions() {
    return parts.runner.positions;
  },
  entered: ({ scene, previous, stack }) => {
    internals.eachModule((module) => module.onEnterScene(scene, previous, stack));
    if (parts.saves.savesSceneEntries && playsStory(internals)) {
      parts.saves.noteSceneEntry(scene);
    }
  },
  arrived: (scene) => {
    if (!parts.planner.simulating) {
      parts.history.noteArrival(scene, parts.saves.sceneArrival());
    } else if (parts.planner.pastTarget) {
      parts.history.noteStartArrival(scene, parts.saves.sceneArrival());
    }
  },
});

const beatHost = (
  internals: GameInternals,
  parts: GameCollaborators,
): BeatHost => {
  const { game } = internals;
  return {
    stage: game,
    get coordinator() {
      return internals.coordinator;
    },
    get running() {
      return game.state === "running";
    },
    get simulating() {
      return parts.planner.simulating;
    },
    get replaying() {
      return parts.planner.replaying;
    },
    get holdingFlush() {
      return parts.preview.holdingFlush;
    },
    get reachedTarget() {
      return parts.planner.reachedTarget;
    },
    get endedAs() {
      return parts.runner.endedAs;
    },
    get shownOnScreen() {
      return internals.shownBeat;
    },
    get shownEnding() {
      return game.shownEnding;
    },
    get history() {
      return parts.history;
    },
    get saves() {
      return parts.saves;
    },
    present: (instructions, options) =>
      presentBeat(internals, instructions, options),
    dropCoordinator: () => internals.dropCoordinator(),
    noteShown: (instructions) => {
      if (parts.planner.simulating) {
        parts.planner.noteShown(instructions);
        return;
      }
      parts.history.noteShownChoices(instructions);
      internals.shownBeat = instructions;
    },
    hold: (instructions) => parts.preview.hold(instructions),
    holdStop: (reason) => holdStop(internals, parts, reason),
    announceStop: () => parts.inspector.announceStop(),
    endingLocation: () =>
      parts.runner.lastExecutedDocumentLocation() ??
      parts.view.documentLocationOf(parts.runner.positions.previous()) ??
      parts.view.documentLocationOf(parts.planner.startAddress),
    checkpoint: () => game.checkpoint(),
    pause: () => game.pause(),
    sendTogether: (work) => game.connection.together(work),
    notifyAwaitingInteraction: (choices) =>
      parts.reporter.awaitingInteraction(choices),
    notifyFinished: (ending) => parts.reporter.finished(ending),
  };
};

const runnerHost = (
  internals: GameInternals,
  parts: GameCollaborators,
): RunnerHost => {
  const { game } = internals;
  return {
    get simulating() {
      return parts.planner.simulating;
    },
    get replaying() {
      return parts.planner.replaying;
    },
    get holdingFlush() {
      return parts.preview.holdingFlush;
    },
    get recordsExecuted() {
      return parts.planner.recordsExecuted;
    },
    get awaitsRouteStep() {
      return parts.planner.awaitsStep;
    },
    get stopsAfter() {
      return parts.planner.watchesAfter;
    },
    get reachedTarget() {
      return parts.planner.reachedTarget;
    },
    get interpreter() {
      return game.module.interpreter;
    },
    get inspector() {
      return parts.inspector;
    },
    get history() {
      return parts.history;
    },
    startPlan: (flow) => parts.saveValues.startPlan(flow),
    forkRun: () => forkRun(parts),
    cancelPreview: () => parts.preview.cancelPreview(),
    endTurn: () => {
      internals.coordinator?.endTurn();
      internals.dropCoordinator();
    },
    finishBeforeStep: () => internals.coordinator?.finishBeforeStep(),
    releaseAbandonedGates: () => game.module.assets.releaseAbandonedGates(),
    storyReset: () => parts.planner.loseTargetWatch(),
    passed: (address) => parts.planner.passed(address),
    arriveAtTarget: (status, stepping) =>
      parts.planner.arriveAtTarget(status, stepping),
    stoppedByEngine: () => parts.planner.stoppedByEngine(),
    choiceTaken: (menu, index) => {
      game.module.ui.page.choose(index);
      if (!parts.planner.simulating) {
        parts.history.notePlayedMenu({
          sources: menu.map((choice) => String(choice.address)),
          taken: String(menu[index]?.address),
        });
      }
    },
    report: (message, type, location, endsStory) =>
      internals.report(message, type, location, endsStory),
    notifyExecuted: () => parts.reporter.executed(),
    notifyHitBreakpoint: () => parts.reporter.hitBreakpoint(),
    notifyStepped: () => parts.reporter.stepped(),
  };
};

const plannerHost = (
  { game, eachModule }: GameInternals,
  parts: GameCollaborators,
): PlannerHost => ({
  get interpreter() {
    return game.module.interpreter;
  },
  get checkpoints() {
    return parts.history.checkpoints;
  },
  get system() {
    return game.context.system;
  },
  get beats() {
    return parts.beats;
  },
  get startPlans() {
    return game.startPlans;
  },
  startPlanKey: (from) => parts.saveValues.startPlanKey(from),
  resetModules: () =>
    eachModule((module) => void module.load({})),
  replayStarted: () => {
    parts.history.forgetStartArrivals();
    parts.scenes.forgetEntering();
    eachModule((module) => module.onReplay());
  },
  replayEnded: () =>
    eachModule((module) => module.onReplayEnd()),
  simulationFailed: () => game.module.ui.forgetReplay(),
  restoreCheckpoint: (index) =>
    game.restoreCheckpoint(index) && !game.module.ui.replayOutdated,
  restoreScreen: (index, joined) => {
    parts.saves.restoreScreen(index);
    if (joined) {
      game.module.ui.followReplay(joined.layout);
    }
  },
  checkpoint: () => game.checkpoint(),
  play: () => {
    game.module.ui.followReplay();
    game.continue(true);
  },
});

const debugHost = (
  { game }: GameInternals,
  parts: GameCollaborators,
): DebugHost => ({
  get defines() {
    return game.context;
  },
  get executingLocation() {
    return parts.runner.executingLocation;
  },
  get awaiting() {
    return parts.runner.awaiting;
  },
  get endedAt() {
    return parts.beats.ending?.location ?? null;
  },
  lastExecutedAddress: () => parts.runner.lastExecutedAddress(),
});

const checkpointHost = (
  { game }: GameInternals,
  vm: Vm,
  parts: GameCollaborators,
): CheckpointHost => ({
  captureBeat: (kind) => vm.captureBeat(kind),
  releaseSnapshot: (snapshot) => vm.releaseSnapshot(snapshot),
  snapshotNeeds: (snapshot) => vm.snapshotNeeds(snapshot),
  snapshotsSize: (snapshots, within) => vm.snapshotsSize(snapshots, within),
  saveWithoutStory: () => {
    if (game.replaying) {
      game.module.ui.keepReplay();
    }
    return parts.saves.buildCheckpoint();
  },
  saveOf: (snapshot) => {
    const routed =
      parts.planner.plannedRoute !== null && game.state !== "running";
    return parts.saves.storyAt(snapshot, routed ? "reached" : "beat");
  },
  durableExecuted: (executed) => parts.saves.durableExecuted(executed),
  snapshotRuntime: () => parts.runner.runtimeState.snapshotFull(),
  drainRuntime: () => parts.runner.runtimeState.drainDeltas(),
});

const rollHost = (
  internals: GameInternals,
  parts: GameCollaborators,
): RollHost => {
  const { game } = internals;
  return {
    get destroyed() {
      return game.destroyed;
    },
    get ended() {
      return parts.beats.ending !== null;
    },
    get whenDestroyed() {
      return internals.whenDestroyed;
    },
    get connection() {
      return game.connection;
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
    stoppedDepth: () => parts.inspector.stoppedDepth(),
    restoreCheckpoint: (index) => game.restoreCheckpoint(index),
    rerunToMenu: () => parts.runner.rerunToMenu(),
    leaveShownBeat: () => {
      parts.beats.forgetEnding();
      internals.dropCoordinator();
    },
    standOnRestored: () => {
      parts.scenes.observe(parts.runner.lastExecutedAddress());
      parts.saves.noteSceneEntry(null);
      const location = parts.runner.standOnLastExecuted();
      return location ? parts.view.documentLocation(location) : null;
    },
    showRestored: (shown) => {
      parts.beats.showStartingDisplayMode();
      internals.shownBeat = shown;
      internals.dropCoordinator();
      presentBeat(internals, shown, { settled: "restored" });
    },
  };
};

const saveHost = (
  internals: GameInternals,
  parts: GameCollaborators,
): SaveHost => {
  const { game } = internals;
  return {
    get connection() {
      return game.connection;
    },
    get ui() {
      return game.module.ui;
    },
    get previewing() {
      const previewing = game.context.system.previewing;
      return previewing != null && previewing !== false;
    },
    get scene() {
      return parts.scenes.current;
    },
    get shown() {
      const instructions = internals.shownBeat;
      return instructions
        ? {
            instructions,
            imageRecordsBefore: internals.coordinator?.imageRecordsBefore,
            styleImageRecordsAfter:
              internals.coordinator?.styleImageRecordsAfter,
          }
        : null;
    },
    get consoleOpen() {
      return parts.planner.consoleOpen;
    },
    get simulatedFrom() {
      return parts.planner.simulation !== "none"
        ? parts.planner.simulateFlow
        : undefined;
    },
    get ending() {
      return parts.beats.ending?.kind ?? parts.runner.endedAs;
    },
    get endingError() {
      return parts.beats.ending?.error ?? parts.beats.errorEnding;
    },
    get beatStartInterpreter() {
      return parts.runner.beatStartInterpreter;
    },
    get runtimeState() {
      return parts.runner.runtimeState;
    },
    restoreExecuted: (runtime) => parts.runner.restoreExecuted(runtime),
    modules: () => internals.modules(),
    lastExecutedAddress: () => parts.runner.lastExecutedAddress(),
    lastExecutedLocation: () => parts.runner.lastExecutedDocumentLocation(),
    targetsKeptThroughMenu: (shown) =>
      keptThroughMenu(game, shown, game.module.ui.savedTargets()),
    cancelPreview: () => parts.preview.cancelPreview(),
    discardOpenStoryLine: () => parts.runner.discardOpenStoryLine(),
    awaitLastExecuted: () => parts.runner.awaitLastExecuted(),
    noteChoiceTaken: (menu, index) => parts.runner.noteChoiceTaken(menu, index),
    reportDiagnostics: (diagnostics) =>
      parts.runner.reportDiagnostics(diagnostics),
    reportUnsavable: (message) => internals.report(message, ErrorType.Error),
    restoreStory: (ended, simulatedFrom, consoleOpen) => {
      parts.runner.restoreEnding(ended);
      parts.planner.consoleOpen = consoleOpen;
      if (simulatedFrom) {
        parts.planner.simulation = "success";
        parts.planner.simulateFlow = simulatedFrom;
      } else {
        parts.runner.tunnelsFrom(null);
      }
    },
    log: (message, severity) => game.log(message, severity),
  };
};

const stopsSkip = (game: Game<any>, parts: GameCollaborators): boolean =>
  game.awaitingResume || parts.beats.ending !== null;

const advanceHost = (
  internals: GameInternals,
  parts: GameCollaborators,
  game = internals.game,
): AdvanceHost => ({
  get interpreter() {
    return game.module.interpreter;
  },
  continue: () => void game.continue(),
  checkpoint: () => game.checkpoint(),
  forkRun: () => forkRun(parts),
  rollForward: () => {
    game.rollForward("beat").catch((error) => game.log(error, "error"));
  },
  setSkipping: (skipping) => {
    game.context.system.skipping = skipping;
  },
  finishShown: () => internals.coordinator?.finishAtOnce(),
  get passesShown() {
    return (
      !stopsSkip(game, parts) && internals.coordinator?.shouldContinue() === 1
    );
  },
  get stopped() {
    return stopsSkip(game, parts);
  },
});

const previewHost = (
  internals: GameInternals,
  parts: GameCollaborators,
): PreviewHost => {
  const { game } = internals;
  return {
    stage: game,
    get running() {
      return game.state === "running";
    },
    get destroyed() {
      return game.destroyed;
    },
    get clock() {
      return game.clock;
    },
    get reporter() {
      return parts.reporter;
    },
    get coordinator() {
      return internals.coordinator;
    },
    set coordinator(coordinator) {
      internals.coordinator = coordinator;
    },
    present: (instructions, options) =>
      presentBeat(internals, instructions, options),
    dropCoordinator: () => internals.dropCoordinator(),
    enterPreviewing: () => internals.enterPreviewing(),
    beginExecution: () => parts.runner.executeFrom([-1, -1, -1, -1, -1]),
    forgetExecution: () => {
      parts.runner.runtimeState = new RuntimeState();
    },
    observeScene: (address) => parts.scenes.observe(address),
    jumpTo: (address) => parts.runner.jumpTo(address, true),
    play: (preserveExecutionInfo) => void game.continue(preserveExecutionInfo),
    clearChoices: () => parts.history.clearChoices("leave choices"),
    noteShownChoices: (instructions) =>
      parts.history.noteShownChoices(instructions),
    checkpoint: () => game.checkpoint(),
    replaceCheckpoint: () => {
      const { checkpoints } = parts.history;
      checkpoints.truncate(checkpoints.length - 1);
      game.checkpoint();
    },
    showEndingOnPage: (kind) => parts.beats.showEndingOnPage(kind),
    previewShown: () =>
    internals.eachModule((module) => module.onPreview()),
    update: (time) => game.update(time),
    reset: () => game.reset(),
    connect: (send) => game.connect(send),
  };
};

export const createCollaborators = (
  internals: GameInternals,
  view: ProgramView,
  vm: Vm,
  saveHistory: number,
  options: GameConfiguration,
): GameCollaborators => {
  const parts = { view } as GameCollaborators;
  parts.saveValues = new SaveValueEditor(
    view,
    vm,
    internals.storyHost,
    saveHistory,
  );
  parts.breakpoints = new BreakpointRegistry(view, vm);
  parts.inspector = new DebugInspector(vm, view, debugHost(internals, parts));
  parts.scenes = new SceneObserver(
    view,
    sceneHost(internals, parts, options.recordsSceneArrivals ?? false),
  );
  parts.beats = new BeatPresenter(
    vm,
    beatHost(internals, parts),
    options.startingDisplayMode,
  );
  parts.runner = new StoryRunner(
    {
      vm,
      view,
      breakpoints: parts.breakpoints,
      scenes: parts.scenes,
      beats: parts.beats,
    },
    runnerHost(internals, parts),
    { stepLimit: options.executionStepLimit },
  );
  parts.planner = new RoutePlanner(
    vm,
    view,
    parts.runner,
    plannerHost(internals, parts),
  );
  parts.history = new RunHistoryController(
    checkpointHost(internals, vm, parts),
    rollHost(internals, parts),
    {
      baseInterval: options.checkpointBaseInterval,
      byteBudget: options.checkpointByteBudget,
    },
  );
  parts.saves = new GameSaveStore(
    vm,
    view,
    parts.breakpoints,
    parts.history.checkpoints,
    saveHost(internals, parts),
    {
      version: options.version,
      savesSceneEntries: options.savesSceneEntries,
    },
  );
  parts.reporter = new RunReporter(parts, internals.game);
  parts.advance = new PlayerAdvance(parts, advanceHost(internals, parts));
  parts.preview = new GamePreviewController(
    view,
    parts.planner,
    previewHost(internals, parts),
  );
  return parts;
};
